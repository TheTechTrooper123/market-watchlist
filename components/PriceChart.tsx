"use client";

import { useEffect, useRef, useState } from "react";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { formatPrice } from "@/lib/format";
import type { PriceSeries } from "@/lib/types";

type Style = "candles" | "area";
type Granularity = "monthly" | "weekly" | "daily";
type FineGranularity = Exclude<Granularity, "monthly">;

type CandlePoint = { t: number; o: number; h: number; l: number; c: number };

type Props = {
  symbol: string;
  /** Monthly OHLC candles with their Unix timestamps. */
  series: PriceSeries;
  currency: string;
};

const DAY_FORMAT = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const MONTH_FORMAT = new Intl.DateTimeFormat("de-DE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** Hex colours can be extended with an alpha suffix; other formats are kept. */
function withAlpha(color: string, alpha: string) {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

function timeoutSignal(milliseconds: number) {
  return typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(milliseconds)
    : undefined;
}

function isValidSeries(data: unknown): data is PriceSeries {
  if (!data || typeof data !== "object") return false;
  const series = data as PriceSeries;
  return (
    Array.isArray(series.t) &&
    series.t.length >= 2 &&
    [series.o, series.h, series.l, series.c].every(
      (values) => Array.isArray(values) && values.length === series.t.length,
    )
  );
}

/** Price without the currency, which the legend prints once. */
function formatValue(value: number) {
  return formatPrice(value, "").trim();
}

function legendDate(timestamp: number, granularity: Granularity) {
  const date = new Date(timestamp * 1000);
  if (granularity === "monthly") return MONTH_FORMAT.format(date);
  const day = DAY_FORMAT.format(date);
  return granularity === "weekly" ? `Woche ab ${day}` : day;
}

/** Client-side interactive chart; the page itself stays server-rendered. */
export default function PriceChart({ symbol, series, currency }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<ISeriesApi<"Area"> | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const styleRef = useRef<Style>("candles");
  const requestRef = useRef(0);
  const pendingRef = useRef<Partial<Record<FineGranularity, Promise<PriceSeries | null>>>>(
    {},
  );
  const [style, setStyle] = useState<Style>("candles");
  const [granularity, setGranularity] = useState<Granularity>("monthly");
  const [weekly, setWeekly] = useState<PriceSeries | null>(null);
  const [daily, setDaily] = useState<PriceSeries | null>(null);
  const [loading, setLoading] = useState<FineGranularity | null>(null);
  const [error, setError] = useState(false);
  const [hover, setHover] = useState<CandlePoint | null>(null);

  const fine = granularity === "weekly" ? weekly : granularity === "daily" ? daily : null;
  const active = fine ?? series;
  const rangeLabel = granularity === "daily" ? "1 Jahr" : "10 Jahre";

  useEffect(() => {
    styleRef.current = style;
  }, [style]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || active.c.length < 2) return;

    const styles = getComputedStyle(container);
    const color = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    const up = color("--up", "#3fb950");
    const down = color("--down", "#f2555a");
    const border = color("--border", "#1d2b38");
    const muted = color("--muted", "#8494a4");
    const rising = active.c[active.c.length - 1] >= active.c[0];
    const line = rising ? up : down;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: muted,
        fontFamily: styles.fontFamily || "ui-sans-serif, system-ui, sans-serif",
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: border },
        horzLines: { color: border },
      },
      rightPriceScale: { borderColor: border },
      timeScale: { borderColor: border, rightOffset: 2 },
      crosshair: {
        horzLine: { labelBackgroundColor: line },
        vertLine: { labelBackgroundColor: line },
      },
      localization: {
        locale: "de-DE",
        priceFormatter: (price: number) => formatPrice(price, currency),
      },
    });

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderUpColor: up,
      borderDownColor: down,
      wickUpColor: up,
      wickDownColor: down,
      priceLineVisible: false,
      visible: styleRef.current === "candles",
    });
    candles.setData(
      active.t.map((time, index) => ({
        time: time as UTCTimestamp,
        open: active.o[index],
        high: active.h[index],
        low: active.l[index],
        close: active.c[index],
      })),
    );
    candleRef.current = candles;

    const area = chart.addSeries(AreaSeries, {
      lineColor: line,
      topColor: withAlpha(line, "33"),
      bottomColor: withAlpha(line, "00"),
      lineWidth: 2,
      priceLineVisible: false,
      visible: styleRef.current === "area",
    });
    area.setData(
      active.t.map((time, index) => ({
        time: time as UTCTimestamp,
        value: active.c[index],
      })),
    );
    areaRef.current = area;

    const byTime = new Map<number, CandlePoint>();
    active.t.forEach((time, index) => {
      byTime.set(time, {
        t: time,
        o: active.o[index],
        h: active.h[index],
        l: active.l[index],
        c: active.c[index],
      });
    });

    setHover(null);
    chart.subscribeCrosshairMove((param) => {
      if (!param.point || typeof param.time !== "number") {
        setHover(null);
        return;
      }
      setHover(byTime.get(param.time) ?? null);
    });

    chart.timeScale().fitContent();

    return () => {
      chart.remove();
      candleRef.current = null;
      areaRef.current = null;
    };
  }, [active, currency]);

  useEffect(() => {
    areaRef.current?.applyOptions({ visible: style === "area" });
    candleRef.current?.applyOptions({ visible: style === "candles" });
  }, [style]);

  function loadFineSeries(kind: FineGranularity): Promise<PriceSeries | null> {
    const cached = kind === "weekly" ? weekly : daily;
    if (cached) return Promise.resolve(cached);

    const pending = pendingRef.current[kind];
    if (pending) return pending;

    const query = kind === "weekly" ? "interval=1wk&range=10y" : "interval=1d&range=1y";
    const promise = fetch(`/api/series/${encodeURIComponent(symbol)}?${query}`, {
      signal: timeoutSignal(8000),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: unknown = await response.json();
        if (!isValidSeries(data)) throw new Error("ungültige Reihe");
        if (kind === "weekly") setWeekly(data);
        else setDaily(data);
        return data;
      })
      .catch(() => null)
      .finally(() => {
        pendingRef.current[kind] = undefined;
      });

    pendingRef.current[kind] = promise;
    return promise;
  }

  function showMonthly() {
    // Cancels a finer request that is still in flight.
    requestRef.current += 1;
    setGranularity("monthly");
    setError(false);
    setLoading(null);
  }

  async function showGranularity(kind: FineGranularity) {
    const cached = kind === "weekly" ? weekly : daily;
    if (cached) {
      requestRef.current += 1;
      setGranularity(kind);
      setError(false);
      setLoading(null);
      return;
    }

    const request = requestRef.current + 1;
    requestRef.current = request;
    setLoading(kind);
    setError(false);

    const data = await loadFineSeries(kind);
    if (request !== requestRef.current) return;

    setLoading(null);
    if (!data) {
      setError(true);
      setGranularity("monthly");
      return;
    }
    setGranularity(kind);
  }

  const lastIndex = active.t.length - 1;
  const shown = hover ?? {
    t: active.t[lastIndex],
    o: active.o[lastIndex],
    h: active.h[lastIndex],
    l: active.l[lastIndex],
    c: active.c[lastIndex],
  };

  return (
    <div className="chart">
      <div className="chart-toolbar">
        <div className="chart-controls">
          <div className="chart-group">
            <span className="chart-group-label">Darstellung</span>
            <div className="chart-toggle" role="group" aria-label="Darstellung">
              <button
                type="button"
                aria-pressed={style === "candles"}
                onClick={() => setStyle("candles")}
              >
                Kerzen
              </button>
              <button
                type="button"
                aria-pressed={style === "area"}
                onClick={() => setStyle("area")}
              >
                Fläche
              </button>
            </div>
          </div>
          <div className="chart-group">
            <span className="chart-group-label">Zeitraum</span>
            <div className="chart-toggle" role="group" aria-label="Zeitraum">
              <button
                type="button"
                aria-pressed={granularity === "monthly"}
                onClick={showMonthly}
              >
                Monatlich
              </button>
              <button
                type="button"
                aria-pressed={granularity === "weekly"}
                onClick={() => void showGranularity("weekly")}
                onPointerEnter={() => void loadFineSeries("weekly")}
                onFocus={() => void loadFineSeries("weekly")}
                disabled={loading === "weekly"}
              >
                {loading === "weekly" ? "Lädt …" : "Wöchentlich"}
              </button>
              <button
                type="button"
                aria-pressed={granularity === "daily"}
                onClick={() => void showGranularity("daily")}
                onPointerEnter={() => void loadFineSeries("daily")}
                onFocus={() => void loadFineSeries("daily")}
                disabled={loading === "daily"}
              >
                {loading === "daily" ? "Lädt …" : "Täglich"}
              </button>
            </div>
          </div>
        </div>
        {error ? (
          <span className="chart-status is-error">
            Feinere Daten nicht verfügbar – Monatsansicht bleibt.
          </span>
        ) : null}
      </div>
      <div className="chart-legend">
        <span className="chart-legend-date">{legendDate(shown.t, granularity)}</span>{" "}
        <span className="chart-legend-range">{rangeLabel}</span>{" "}
        <span className="chart-legend-values">
          O <b>{formatValue(shown.o)}</b> · H <b>{formatValue(shown.h)}</b> · T{" "}
          <b>{formatValue(shown.l)}</b> · S <b>{formatValue(shown.c)}</b>{" "}
          <span className="chart-legend-currency">{currency}</span>
        </span>
      </div>
      <div
        ref={containerRef}
        className="chart-canvas"
        role="img"
        aria-label={
          granularity === "daily"
            ? "Tageskerzen des letzten Jahres"
            : granularity === "weekly"
              ? "Wochenkerzen der letzten zehn Jahre"
              : "Monatskerzen der letzten zehn Jahre"
        }
      />
      <p className="chart-credit">
        Diagramm:{" "}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
          Lightweight Charts™
        </a>{" "}
        © TradingView, Inc. · Kurse: Yahoo Finance
      </p>
    </div>
  );
}
