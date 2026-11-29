import { NextResponse } from "next/server";
import { loadSnapshot } from "@/lib/data";
import type { PriceSeries } from "@/lib/types";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const WEEK_SECONDS = 7 * 24 * 60 * 60;
const formatters = new Map<string, Intl.DateTimeFormat>();

type Interval = "1d" | "1wk";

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

/**
 * Weekly candles merge the extra bar of the running week; daily candles merge
 * two bars of the same trading day. Both are normalised to the exchange day.
 */
function buildSeries(
  chart: YahooChart | undefined,
  interval: Interval,
): PriceSeries | null {
  const timestamps = chart?.timestamp ?? [];
  const quote = chart?.indicators?.quote?.[0] ?? {};
  const closes = quote.close ?? [];
  const timeZone = chart?.meta?.exchangeTimezoneName ?? "UTC";
  const mergeWindow = interval === "1wk" ? WEEK_SECONDS : 1;
  const points: { t: number; o: number; h: number; l: number; c: number }[] = [];

  for (let index = 0; index < closes.length; index++) {
    const close = closes[index];
    if (typeof close !== "number" || !timestamps[index]) continue;

    const open = typeof quote.open?.[index] === "number" ? quote.open[index]! : close;
    const high = typeof quote.high?.[index] === "number" ? quote.high[index]! : close;
    const low = typeof quote.low?.[index] === "number" ? quote.low[index]! : close;
    const day = utcDay(timestamps[index], timeZone);
    const previous = points[points.length - 1];

    if (previous && day - previous.t < mergeWindow) {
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
  request: Request,
  { params }: { params: Promise<{ symbol: string }> },
) {
  const { symbol } = await params;
  // The live snapshot, not the build-time copy: companies that entered the list
  // with today's screener already have a detail page and need their series too.
  const snapshot = await loadSnapshot();
  if (!snapshot.companies.some((company) => company.symbol === symbol)) {
    return NextResponse.json({ error: "Unbekanntes Symbol." }, { status: 404 });
  }

  const requested = new URL(request.url).searchParams.get("interval");
  const interval: Interval = requested === "1d" ? "1d" : "1wk";
  const range = interval === "1d" ? "1y" : "10y";
  const maxAge = interval === "1d" ? 900 : 3600;

  try {
    const response = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`,
      {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(8000),
        next: { revalidate: maxAge },
      },
    );
    if (!response.ok) throw new Error(`Yahoo antwortet mit ${response.status}`);

    const payload = (await response.json()) as { chart?: { result?: YahooChart[] } };
    const series = buildSeries(payload.chart?.result?.[0], interval);
    if (!series) throw new Error("keine Kursreihe");

    return NextResponse.json(series, {
      headers: {
        "Cache-Control": `public, max-age=0, s-maxage=${maxAge}, stale-while-revalidate=86400`,
      },
    });
  } catch (error) {
    console.error(`Kursreihe für ${symbol} (${interval}) nicht verfügbar:`, error);
    return NextResponse.json(
      { error: "Kursreihe derzeit nicht verfügbar." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
