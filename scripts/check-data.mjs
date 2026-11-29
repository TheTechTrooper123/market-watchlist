#!/usr/bin/env node
/**
 * Plausibilitätsprüfung der erzeugten Daten. Läuft in der CI vor dem Commit
 * und bricht ab, wenn Zählungen, Zeitstempel oder OHLC-Grenzen nicht stimmen.
 */
import { readFileSync } from "node:fs";

import { HISTORY_SHARDS, historyShard } from "../lib/historyShards.mjs";
import { VENUE_CURRENCIES } from "./lib/config.mjs";
import { splitCurrency } from "./lib/currency.mjs";

const MIN_COMPANIES = 300;
const MIN_SERIES = 300;
const MIN_CANDLES = 60;
const MAX_REPORTED_ERRORS = 15;

const errors = [];
const fail = (message) => {
  if (errors.length < MAX_REPORTED_ERRORS) errors.push(message);
};

function readData(file) {
  return JSON.parse(
    readFileSync(new URL(`../data/${file}`, import.meta.url), "utf8"),
  );
}

const snapshot = readData("watchlist.json");
const companies = snapshot.companies ?? [];

/** Merges the shard files back into one map; remembers the file of each symbol. */
function readSeries() {
  const series = {};
  const shardOf = new Map();

  for (let index = 0; index < HISTORY_SHARDS; index++) {
    const shard = readData(`history/${index}.json`);
    for (const [symbol, values] of Object.entries(shard.series ?? {})) {
      series[symbol] = values;
      shardOf.set(symbol, index);
    }
  }

  return { series, shardOf };
}

const { series, shardOf } = readSeries();

if (!snapshot.generatedAt) fail("watchlist.json: generatedAt fehlt");
if (!snapshot.asOf) fail("watchlist.json: asOf fehlt");
if (companies.length < MIN_COMPANIES) {
  fail(`watchlist.json: nur ${companies.length} Unternehmen (min. ${MIN_COMPANIES})`);
}
if (Object.keys(series).length < MIN_SERIES) {
  fail(`data/history: nur ${Object.keys(series).length} Reihen (min. ${MIN_SERIES})`);
}
if (snapshot.stats?.companies !== companies.length) {
  fail(
    `watchlist.json: stats.companies ${snapshot.stats?.companies} ≠ ${companies.length} Unternehmen`,
  );
}
if (snapshot.criteria?.venues !== snapshot.venues?.length) {
  fail(
    `watchlist.json: criteria.venues ${snapshot.criteria?.venues} ≠ ${snapshot.venues?.length} Börsen`,
  );
}

const symbols = new Set();
for (const [index, company] of companies.entries()) {
  if (!company.symbol || typeof company.symbol !== "string") {
    fail("watchlist.json: Unternehmen ohne Symbol");
    continue;
  }
  if (company.rank !== index + 1) {
    fail(`${company.symbol}: Rang ${company.rank} statt ${index + 1}`);
  }
  if (index > 0 && companies[index - 1].marketCapUsd < company.marketCapUsd) {
    fail(`${company.symbol}: nicht absteigend nach Marktkapitalisierung sortiert`);
  }
  const allowedCurrencies = VENUE_CURRENCIES[company.exchangeCode];
  if (
    allowedCurrencies &&
    !allowedCurrencies.includes(splitCurrency(company.currency ?? "USD").code)
  ) {
    fail(
      `${company.symbol}: ${company.currency} ist keine Handelswährung von ${company.exchangeCode}`,
    );
  }
  if (symbols.has(company.symbol)) {
    fail(`watchlist.json: Symbol ${company.symbol} doppelt`);
  }
  symbols.add(company.symbol);
  if (!Number.isFinite(company.price) || company.price <= 0) {
    fail(`${company.symbol}: ungültiger Kurs`);
  }
  if (!Number.isFinite(company.marketCapUsd) || company.marketCapUsd <= 0) {
    fail(`${company.symbol}: ungültige Marktkapitalisierung`);
  }
  if (
    !Array.isArray(company.spark) ||
    company.spark.length < 2 ||
    !company.spark.every((value) => Number.isFinite(value) && value > 0)
  ) {
    fail(`${company.symbol}: keine brauchbaren Sparkline-Daten`);
  }
}

/**
 * The snapshot date must be the session most quotes belong to; otherwise a
 * handful of Sunday quotes from Gulf exchanges would date the whole list.
 */
function dominantQuoteDate() {
  const dates = new Map();
  for (const company of companies) {
    if (!company.priceAsOf) continue;
    dates.set(company.priceAsOf, (dates.get(company.priceAsOf) ?? 0) + 1);
  }

  let best = null;
  for (const [date, count] of dates) {
    const bestCount = best === null ? -1 : dates.get(best);
    if (count > bestCount || (count === bestCount && date > best)) best = date;
  }
  return best;
}

const expectedAsOf = dominantQuoteDate();
if (expectedAsOf && snapshot.asOf !== expectedAsOf) {
  fail(`watchlist.json: asOf ${snapshot.asOf}, häufigster Kursstand ist ${expectedAsOf}`);
}

let candleCount = 0;
for (const [symbol, values] of Object.entries(series)) {
  if (!symbols.has(symbol)) {
    fail(`${symbol}: Kursreihe ohne Unternehmen`);
    continue;
  }
  if (shardOf.get(symbol) !== historyShard(symbol)) {
    fail(`${symbol}: liegt in Datei ${shardOf.get(symbol)}.json statt ${historyShard(symbol)}.json`);
  }
  const { t, o, h, l, c } = values ?? {};
  if (![t, o, h, l, c].every(Array.isArray)) {
    fail(`${symbol}: unvollständige Kursreihe`);
    continue;
  }
  const length = t.length;
  if (length < MIN_CANDLES || [o, h, l, c].some((array) => array.length !== length)) {
    fail(`${symbol}: ${length} Kerzen, Arrays unterschiedlich lang`);
    continue;
  }
  candleCount += length;

  for (let index = 0; index < length; index++) {
    if (!Number.isInteger(t[index]) || t[index] <= 0) {
      fail(`${symbol}: ungültiger Zeitstempel an Position ${index}`);
      break;
    }
    if (new Date(t[index] * 1000).getUTCDate() !== 1) {
      fail(`${symbol}: Zeitstempel ${t[index]} ist kein Monatsanfang`);
      break;
    }
    if (index > 0 && !(t[index] > t[index - 1])) {
      fail(`${symbol}: Zeitstempel nicht aufsteigend an Position ${index}`);
      break;
    }
    if (![o[index], h[index], l[index], c[index]].every(Number.isFinite)) {
      fail(`${symbol}: ungültiger OHLC-Wert an Position ${index}`);
      break;
    }
    if (h[index] < Math.max(o[index], c[index]) || l[index] > Math.min(o[index], c[index])) {
      fail(`${symbol}: Hoch/Tief verletzt an Position ${index}`);
      break;
    }
  }
}

if (errors.length > 0) {
  console.error(`Datenprüfung fehlgeschlagen (${errors.length} gemeldete Fehler):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(
  `Datenprüfung ok: ${companies.length} Unternehmen, ${Object.keys(series).length} Reihen, ${candleCount} Monatskerzen.`,
);
