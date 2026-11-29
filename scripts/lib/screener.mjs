/**
 * The daily screening pipeline: read every venue, keep common shares of
 * companies worth at least USD 50bn, follow each company on one primary listing
 * and require ten years of price history. Writes the snapshot and the monthly
 * series.
 */

import fs from "node:fs/promises";
import path from "node:path";

import {
  FX_CURRENCIES,
  HISTORY_CONCURRENCY,
  MAX_PLAUSIBLE_MARKET_CAP_USD,
  MAX_QUOTES_PER_VENUE,
  MIN_FALLBACK_TURNOVER_RATIO,
  MIN_HISTORY_YEARS,
  MIN_MARKET_CAP_USD,
  OUTPUT_PATHS,
  PROFILE_CONCURRENCY,
  SCREEN_THRESHOLD_RATIO,
  VENUE_BY_CODE,
  VENUES,
  VENUE_CURRENCIES,
  VENUE_MCAP_CURRENCY,
  homeMarkets,
} from "./config.mjs";
import { HISTORY_SHARDS, historyShard } from "../../lib/historyShards.mjs";
import { mapWithLimit } from "./concurrency.mjs";
import { loadFxRates, splitCurrency } from "./currency.mjs";
import { isNonCommonStock, normalizeName, shareClassRank } from "./shares.mjs";

/** Why a listing did not make it into the watchlist. Keys are shown on the site. */
const DROP_REASONS = {
  belowThreshold: "unter 50 Mrd. USD",
  noQuote: "keine Kursdaten / kein Marktwert",
  implausible: "unplausible Kursdaten",
  notCommonStock: "keine Stammaktie (Fonds, Vorzüge, Anleihe, ADR)",
  noName: "ohne Firmennamen",
  foreignCurrency: "Zweitnotierung in fremder Handelswährung",
  foreignListingOnly: "nur Zweitnotierung / Hinterlegungsschein",
  noHistory: "keine Kurshistorie",
  shortHistory: `unter ${MIN_HISTORY_YEARS} Jahren Historie`,
  fewPrices: "zu wenige Kurspunkte",
};

const MIN_WEEKLY_CLOSES = 20;
const MIN_MONTHLY_CLOSES = 60;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const DAYS_PER_YEAR = 365.25;

function createDropCounter() {
  const counts = {};
  return {
    add(reason, amount = 1) {
      counts[reason] = (counts[reason] ?? 0) + amount;
    },
    counts,
  };
}

/** Reads every venue page by page and tags each quote with its venue. */
async function collectListings(client, fxRates, log) {
  const listings = [];

  for (const venue of VENUES) {
    const mcapCurrency = VENUE_MCAP_CURRENCY[venue.code];
    let thresholdLocal = MIN_MARKET_CAP_USD * SCREEN_THRESHOLD_RATIO;

    if (mcapCurrency) {
      const rate = fxRates[mcapCurrency];
      if (!rate) {
        log(`! skipping ${venue.code}: no fx rate for ${mcapCurrency}`);
        continue;
      }
      thresholdLocal /= rate;
    }

    let offset = 0;
    let total = Number.POSITIVE_INFINITY;
    let collected = 0;

    while (offset < total && offset < MAX_QUOTES_PER_VENUE) {
      const page = await client.screen(venue.code, thresholdLocal, offset);
      total = page.total;
      if (!page.quotes.length) break;

      for (const quote of page.quotes) {
        listings.push({
          ...quote,
          __venue: venue.code,
          __mcapCcy: mcapCurrency ?? quote.currency,
        });
      }
      collected += page.quotes.length;
      offset += page.quotes.length;
    }

    log(`  ${venue.code.padEnd(4)} ${String(collected).padStart(4)} listings above threshold`);
  }

  log(`scanned ${listings.length} listings on ${VENUES.length} venues`);
  return listings;
}

/** Average daily dollar turnover of a listing; 0 when the quote lacks volume. */
function averageTurnoverUsd(quote, fxRates) {
  const { code, factor } = splitCurrency(quote.currency ?? "USD");
  const rate = fxRates[code];
  const price = quote.regularMarketPrice;
  const volume = quote.averageDailyVolume3Month ?? quote.regularMarketVolume;
  if (!rate || !(price > 0) || !(volume > 0)) return 0;
  return (volume * price * rate) / factor;
}

/** Converts market caps to USD and drops everything that is not a common share. */
function toCandidates(listings, fxRates, drops) {
  const candidates = [];

  for (const quote of listings) {
    const allowed = VENUE_CURRENCIES[quote.__venue] ?? [];
    const quoteCurrency = splitCurrency(quote.currency ?? "USD").code;
    if (allowed.length > 0 && !allowed.includes(quoteCurrency)) {
      drops.add(DROP_REASONS.foreignCurrency);
      continue;
    }

    const { code } = splitCurrency(quote.__mcapCcy ?? "USD");
    const rate = fxRates[code];
    if (!rate || !quote.marketCap) {
      drops.add(DROP_REASONS.noQuote);
      continue;
    }

    const marketCapUsd = quote.marketCap * rate;
    if (marketCapUsd < MIN_MARKET_CAP_USD) {
      drops.add(DROP_REASONS.belowThreshold);
      continue;
    }
    if (marketCapUsd > MAX_PLAUSIBLE_MARKET_CAP_USD || !(quote.regularMarketPrice > 0)) {
      drops.add(DROP_REASONS.implausible);
      continue;
    }
    if (isNonCommonStock(quote)) {
      drops.add(DROP_REASONS.notCommonStock);
      continue;
    }

    const name = quote.longName || quote.shortName;
    if (!name) {
      drops.add(DROP_REASONS.noName);
      continue;
    }

    candidates.push({
      symbol: quote.symbol,
      name,
      venue: quote.__venue,
      marketCapUsd,
      currency: quote.currency,
      price: quote.regularMarketPrice ?? null,
      changePct: quote.regularMarketChangePercent ?? null,
      classRank: shareClassRank(quote),
      turnoverUsd: averageTurnoverUsd(quote, fxRates),
    });
  }

  return candidates;
}

/** Groups listings of the same company, regardless of venue or share class. */
function groupByCompany(candidates) {
  const groups = new Map();
  for (const candidate of candidates) {
    const key = normalizeName(candidate.name);
    const group = groups.get(key);
    if (group) group.push(candidate);
    else groups.set(key, [candidate]);
  }
  return groups;
}

/**
 * Every listing needs its issuer domicile: even a company with a single visible
 * listing can be a foreign cross-listing or a depositary receipt.
 */
async function resolveProfiles(client, candidates, log) {
  log(`resolving domicile for ${candidates.length} listings`);

  const profiles = new Map();
  await mapWithLimit(candidates, PROFILE_CONCURRENCY, async (candidate) => {
    try {
      profiles.set(candidate.symbol, await client.profile(candidate.symbol));
    } catch (error) {
      profiles.set(candidate.symbol, {
        country: null,
        sector: null,
        industry: null,
        error: error.message,
      });
    }
  });

  const resolved = [...profiles.values()].filter((profile) => profile?.country).length;
  log(`resolved ${resolved} domiciles`);
  return profiles;
}

/**
 * Orders the listings of every company: the home-market lines first, then by
 * liquidity. The home filter keeps depositary receipts out whenever the
 * ordinary share is on a scanned venue; the liquidity order picks the line the
 * market actually trades (Berkshire B over A, the liquid duplicate line).
 * Companies whose ordinary share is only listed abroad (Chubb, Linde) fall back
 * to their most liquid listing instead of disappearing.
 */
function rankCompanyListings(groups, profiles, drops) {
  const ranked = [];

  for (const listings of groups.values()) {
    const scored = listings.map((listing) => {
      const profile = profiles.get(listing.symbol);
      const country = profile?.country ?? null;
      const venueCountry = VENUE_BY_CODE.get(listing.venue)?.country ?? null;
      return {
        ...listing,
        country,
        sector: profile?.sector ?? null,
        industry: profile?.industry ?? null,
        venueCountry,
        isHome: venueCountry ? homeMarkets(country).includes(venueCountry) : false,
      };
    });

    const home = scored.filter((listing) => listing.isHome);
    // Without a home line, only listings that really trade can stand in: a
    // cross-listing with a handful of shares a day is not a primary listing.
    const traded = scored.filter(
      (listing) => listing.turnoverUsd >= listing.marketCapUsd * MIN_FALLBACK_TURNOVER_RATIO,
    );
    const pool = home.length > 0 ? home : traded;
    if (pool.length === 0) {
      drops.add(DROP_REASONS.foreignListingOnly);
      continue;
    }
    pool.sort(
      (a, b) =>
        b.turnoverUsd - a.turnoverUsd ||
        b.classRank - a.classRank ||
        b.marketCapUsd - a.marketCapUsd,
    );
    ranked.push(pool);
  }

  return ranked;
}

/** One year of weekly closes plus ten years of monthly closes for a listing. */
async function loadHistory(client, symbol) {
  try {
    const [yearChart, decadeChart] = await Promise.all([
      client.chart(symbol, "1y", "1wk"),
      client.chart(symbol, "10y", "1mo"),
    ]);
    const year = yearChart?.chart?.result?.[0];
    if (!year?.meta) return null;
    return { year, decade: decadeChart?.chart?.result?.[0] ?? null };
  } catch {
    return null;
  }
}

const monthFormatters = new Map();

/** Calendar month of a bar in the exchange's timezone (UTC as fallback). */
function exchangeMonth(timestamp, timeZone) {
  let formatter = monthFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    });
    monthFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(new Date(timestamp * 1000));
  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
  };
}

/**
 * Monthly candles for the detail page, or null when the series is too short.
 * Yahoo adds a second, partial bar for the running month, so bars are merged
 * per exchange month; timestamps are normalised to the UTC month start.
 */
function buildMonthlySeries(decadeChart) {
  const timestamps = decadeChart?.timestamp ?? [];
  const quote = decadeChart?.indicators?.quote?.[0] ?? {};
  const opens = quote.open ?? [];
  const highs = quote.high ?? [];
  const lows = quote.low ?? [];
  const closes = quote.close ?? [];
  const timeZone = decadeChart?.meta?.exchangeTimezoneName ?? "UTC";
  const months = new Map();

  for (let index = 0; index < closes.length; index++) {
    const close = closes[index];
    if (typeof close !== "number" || !timestamps[index]) continue;

    const open = typeof opens[index] === "number" ? opens[index] : close;
    const high = typeof highs[index] === "number" ? highs[index] : close;
    const low = typeof lows[index] === "number" ? lows[index] : close;
    const { year, month } = exchangeMonth(timestamps[index], timeZone);
    const key = `${year}-${month}`;
    const candle = months.get(key);

    if (candle) {
      candle.h = Math.max(candle.h, high);
      candle.l = Math.min(candle.l, low);
      candle.c = close;
    } else {
      months.set(key, { year, month, o: open, h: high, l: low, c: close });
    }
  }

  const points = [...months.values()];
  if (points.length < MIN_MONTHLY_CLOSES) return null;

  const round = (value) => Number(value.toFixed(2));
  return {
    t: points.map(({ year, month }) => Date.UTC(year, month - 1, 1) / 1000),
    o: points.map(({ o }) => round(o)),
    // Rounding each value on its own could push the high below the close, so
    // clamp high/low around the rounded open and close.
    h: points.map(({ o, h, c }) => Math.max(round(h), round(o), round(c))),
    l: points.map(({ o, l, c }) => Math.min(round(l), round(o), round(c))),
    c: points.map(({ c }) => round(c)),
  };
}

/** Turns one listing plus its charts into a watchlist entry, or a drop reason. */
function buildCompany(listing, history, now) {
  const chart = history?.year;
  if (!chart?.meta) {
    return { reason: DROP_REASONS.noHistory };
  }

  const meta = chart.meta;
  const firstTradeDate = meta.firstTradeDate ? new Date(meta.firstTradeDate * 1000) : null;
  const years = firstTradeDate
    ? (now - firstTradeDate.getTime()) / (DAYS_PER_YEAR * MILLISECONDS_PER_DAY)
    : 0;
  if (years < MIN_HISTORY_YEARS) {
    return { reason: DROP_REASONS.shortHistory };
  }

  const closes = (chart.indicators?.quote?.[0]?.close ?? []).filter(
    (value) => typeof value === "number",
  );
  if (closes.length < MIN_WEEKLY_CLOSES) {
    return { reason: DROP_REASONS.fewPrices };
  }

  const price = meta.regularMarketPrice ?? closes[closes.length - 1];
  // Yahoo reports the daily change directly. `chartPreviousClose` is the close
  // before the chart's range starts — a year ago for the 1y chart — so it must
  // not be used for a one-day figure.
  const changePct =
    typeof meta.regularMarketChangePercent === "number"
      ? Number(meta.regularMarketChangePercent.toFixed(2))
      : listing.changePct ?? null;

  return {
    company: {
      name: listing.name,
      symbol: listing.symbol,
      exchangeCode: listing.venue,
      exchange: VENUE_BY_CODE.get(listing.venue)?.name ?? listing.venue,
      country: listing.country ?? listing.venueCountry ?? "",
      sector: listing.sector ?? "—",
      industry: listing.industry ?? "—",
      marketCapUsd: Math.round(listing.marketCapUsd),
      price: price ?? null,
      currency: meta.currency ?? listing.currency,
      changePct,
      // Date of the quote itself: markets close at different times and not all
      // trade on the same day, so the snapshot date alone is not enough.
      priceAsOf: meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10)
        : "",
      listingSince: firstTradeDate ? firstTradeDate.toISOString().slice(0, 10) : "",
      yearsHistory: Number(years.toFixed(1)),
      spark: closes.slice(-60).map((value) => Number(value.toFixed(2))),
    },
    series: buildMonthlySeries(history.decade),
    quoteTime: meta.regularMarketTime ?? null,
  };
}

/**
 * Session date most listings belong to. On a weekend or holiday only a few
 * exchanges trade, so the newest quote would date the whole snapshot by an
 * outlier session — four Gulf listings on a Sunday while every US price is
 * from Friday. Ties go to the newer date.
 */
function dominantQuoteDate(quoteDates) {
  let best = null;
  for (const [date, count] of quoteDates) {
    const bestCount = best === null ? -1 : quoteDates.get(best);
    if (count > bestCount || (count === bestCount && date > best)) best = date;
  }
  return best;
}

function buildSnapshot(companies, stats, asOfDate) {
  const generatedAt = new Date().toISOString();
  // The snapshot stands as of the session most quotes belong to, not the moment
  // the screener ran and not the newest outlier quote.
  const asOf = asOfDate ?? generatedAt.slice(0, 10);
  return {
    generatedAt,
    asOf,
    venues: VENUES.map(({ code, name, country }) => ({ code, name, country })),
    criteria: {
      minMarketCapUsd: MIN_MARKET_CAP_USD,
      minHistoryYears: MIN_HISTORY_YEARS,
      venues: VENUES.length,
    },
    stats,
    companies,
  };
}

async function writeJson(segments, payload, spacing = 0) {
  const file = path.join(process.cwd(), ...segments);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(payload, null, spacing) + "\n");
  return file;
}

const relativePath = (file) => path.relative(process.cwd(), file);

/**
 * Writes the monthly series in shards: eight small files instead of one large
 * one, so a detail page loads a few hundred KB and Next can cache the fetch.
 * The monolithic `history.json` of older versions is removed.
 */
async function writeHistoryShards(series, generatedAt) {
  const buckets = Array.from({ length: HISTORY_SHARDS }, () => ({}));
  for (const [symbol, values] of Object.entries(series)) {
    buckets[historyShard(symbol)][symbol] = values;
  }

  const files = [];
  for (let index = 0; index < HISTORY_SHARDS; index++) {
    files.push(
      await writeJson([...OUTPUT_PATHS.historyDir, `${index}.json`], {
        generatedAt,
        series: buckets[index],
      }),
    );
  }
  await fs.rm(path.join(process.cwd(), ...OUTPUT_PATHS.legacyHistory), { force: true });
  return files;
}

/**
 * Runs the whole screen and writes `data/watchlist.json` and the history shards.
 * @param {{ client: import("./yahoo.mjs").YahooClient, log?: typeof console.log }} options
 */
export async function runScreener({ client, log = (...args) => console.log(...args) }) {
  const startedAt = Date.now();

  await client.authenticate();
  log("authenticated against Yahoo Finance");

  const fxRates = await loadFxRates(client, FX_CURRENCIES, log);
  const drops = createDropCounter();

  const listings = await collectListings(client, fxRates, log);
  const candidates = toCandidates(listings, fxRates, drops);
  log(`${candidates.length} common-stock listings above USD 50bn`);

  const groups = groupByCompany(candidates);
  log(`${groups.size} distinct companies`);

  const profiles = await resolveProfiles(client, candidates, log);
  const ranked = rankCompanyListings(groups, profiles, drops);
  log(`${ranked.length} companies with a primary listing`);

  const now = Date.now();
  // Walk each company's listings in order until one has ten years of history:
  // a young duplicate line (China Mobile's A-share from 2022) costs the
  // company nothing because the next line is tried.
  const results = await mapWithLimit(ranked, HISTORY_CONCURRENCY, async (listings) => {
    let reason = DROP_REASONS.noHistory;
    for (const listing of listings) {
      const built = buildCompany(listing, await loadHistory(client, listing.symbol), now);
      if (built.company) return built;
      reason = built.reason;
    }
    return { reason };
  });

  const series = {};
  const companies = [];
  /** How many companies each quote date carries, to date the snapshot by its bulk. */
  const quoteDates = new Map();

  for (const result of results) {
    if (!result.company) {
      drops.add(result.reason ?? DROP_REASONS.noHistory);
      continue;
    }
    if (result.series) series[result.company.symbol] = result.series;
    if (result.quoteTime) {
      const date = new Date(result.quoteTime * 1000).toISOString().slice(0, 10);
      quoteDates.set(date, (quoteDates.get(date) ?? 0) + 1);
    }
    companies.push(result.company);
  }

  companies.sort((a, b) => b.marketCapUsd - a.marketCapUsd);
  companies.forEach((company, index) => {
    company.rank = index + 1;
  });

  const snapshot = buildSnapshot(
    companies,
    {
      companies: companies.length,
      listingsScanned: listings.length,
      companiesBeforeHistoryFilter: ranked.length,
      dropped: drops.counts,
    },
    dominantQuoteDate(quoteDates),
  );

  const historyFiles = await writeHistoryShards(series, snapshot.generatedAt);
  const snapshotFile = await writeJson(OUTPUT_PATHS.snapshot, snapshot, 1);

  log(
    `wrote ${relativePath(historyFiles[0])} … (${historyFiles.length} Dateien): ${Object.keys(series).length} Kursreihen`,
  );
  log(
    `wrote ${relativePath(snapshotFile)}: ${companies.length} companies, Stand ${snapshot.asOf}, in ${(
      (Date.now() - startedAt) / 1000
    ).toFixed(0)}s`,
  );
  log("dropped:", drops.counts);

  return snapshot;
}
