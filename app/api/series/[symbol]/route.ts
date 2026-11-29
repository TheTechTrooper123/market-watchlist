import { NextResponse } from "next/server";
import snapshotJson from "@/data/watchlist.json";
import type { PriceSeries } from "@/lib/types";

/** Weekly candles are fetched on demand; Yahoo answers are cached for an hour. */
export const revalidate = 3600;

const WATCHLIST = new Set(
  (snapshotJson as unknown as { companies: { symbol: string }[] }).companies.map(
    (company) => company.symbol,
  ),
);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const WEEK_SECONDS = 7 * 24 * 60 * 60;
const formatters = new Map<string, Intl.DateTimeFormat>();

type YahooQuote = {
  open?: (number | null)[];
  high?: (number | null)[];
  low?: (number | null)[];
  close?: (number | null)[];
};

type YahooChart = {
  meta?: { exchangeTimezoneName?: string };
  timestamp?: number[];
  indicators?: { quote?: YahooQuote[] };
};

/** UTC midnight of the exchange-local calendar day. */
function utcDay(timestamp: number, timeZone: string): number {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }

  const parts = formatter.formatToParts(new Date(timestamp * 1000));
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(value("year"), value("month") - 1, value("day")) / 1000;
}

/** Weekly candles from Yahoo, merging the extra bar of the running week. */
function buildWeeklySeries(chart: YahooChart | undefined): PriceSeries | null {
  const timestamps = chart?.timestamp ?? [];
  const quote = chart?.indicators?.quote?.[0] ?? {};
  const closes = quote.close ?? [];
  const timeZone = chart?.meta?.exchangeTimezoneName ?? "UTC";
  const points: { t: number; o: number; h: number; l: number; c: number }[] = [];

  for (let index = 0; index < closes.length; index++) {
    const close = closes[index];
    if (typeof close !== "number" || !timestamps[index]) continue;

    const open = typeof quote.open?.[index] === "number" ? quote.open[index]! : close;
    const high = typeof quote.high?.[index] === "number" ? quote.high[index]! : close;
    const low = typeof quote.low?.[index] === "number" ? quote.low[index]! : close;
    const day = utcDay(timestamps[index], timeZone);
    const previous = points[points.length - 1];

    // Yahoo adds the running day as a second bar of the current week.
    if (previous && day - previous.t < WEEK_SECONDS) {
      previous.h = Math.max(previous.h, high);
      previous.l = Math.min(previous.l, low);
      previous.c = close;
    } else {
      points.push({ t: day, o: open, h: high, l: low, c: close });
    }
  }

  if (points.length < 2) return null;

  const round = (value: number) => Number(value.toFixed(2));
  return {
    t: points.map(({ t }) => t),
    o: points.map(({ o }) => round(o)),
    h: points.map(({ o, h, c }) => Math.max(round(h), round(o), round(c))),
    l: points.map(({ o, l, c }) => Math.min(round(l), round(o), round(c))),
    c: points.map(({ c }) => round(c)),
  };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ symbol: string }> },
) {
  const { symbol } = await params;
  if (!WATCHLIST.has(symbol)) {
    return NextResponse.json({ error: "Unbekanntes Symbol." }, { status: 404 });
  }

  try {
    const response = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10y&interval=1wk`,
      {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(8000),
        next: { revalidate: 3600 },
      },
    );
    if (!response.ok) throw new Error(`Yahoo antwortet mit ${response.status}`);

    const payload = (await response.json()) as { chart?: { result?: YahooChart[] } };
    const series = buildWeeklySeries(payload.chart?.result?.[0]);
    if (!series) throw new Error("keine Wochenreihe");

    return NextResponse.json(series, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch (error) {
    console.error(`Wochendaten für ${symbol} nicht verfügbar:`, error);
    return NextResponse.json(
      { error: "Wochendaten derzeit nicht verfügbar." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
