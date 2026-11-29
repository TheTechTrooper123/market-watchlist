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
type Granularity = "monthly" | "weekly";

type Props = {
  symbol: string;
  /** Monthly OHLC candles with their Unix timestamps. */
  series: PriceSeries;
  currency: string;
};

/** Hex colours can be extended with an alpha suffix; other formats are kept. */
function withAlpha(color: string, alpha: string) {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

/** Client-side interactive chart; the page itself stays server-rendered. */
export default function PriceChart({ symbol, series, currency }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<ISeriesApi<"Area"> | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const styleRef = useRef<Style>("candles");
  const requestRef = useRef(0);
  const [style, setStyle] = useState<Style>("candles");
  const [granularity, setGranularity] = useState<Granularity>("monthly");
  const [weekly, setWeekly] = useState<PriceSeries | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const active = granularity === "weekly" && weekly ? weekly : series;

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

  function showMonthly() {
    // Cancels a weekly request that is still in flight.
    requestRef.current += 1;
    setGranularity("monthly");
    setError(false);
    setLoading(false);
  }

  async function showWeekly() {
    if (weekly) {
      requestRef.current += 1;
      setGranularity("weekly");
      return;
    }

    const request = requestRef.current + 1;
    requestRef.current = request;
    setLoading(true);
    setError(false);
    try {
      const response = await fetch(`/api/series/${encodeURIComponent(symbol)}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as PriceSeries;
      if (
        !Array.isArray(data.t) ||
        data.t.length < 2 ||
        data.c.length !== data.t.length ||
        data.o.length !== data.t.length ||
        data.h.length !== data.t.length ||
        data.l.length !== data.t.length
      ) {
        throw new Error("ungültige Reihe");
      }
      if (request !== requestRef.current) return;
      setWeekly(data);
      setGranularity("weekly");
    } catch {
      if (request !== requestRef.current) return;
      setError(true);
      setGranularity("monthly");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }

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
                onClick={showWeekly}
                disabled={loading}
              >
                {loading ? "Lädt …" : "Wöchentlich"}
              </button>
            </div>
          </div>
        </div>
        {error ? (
          <span className="chart-status is-error">
            Wochendaten nicht verfügbar – Monatsansicht bleibt.
          </span>
        ) : null}
      </div>
      <div
        ref={containerRef}
        className="chart-canvas"
        role="img"
        aria-label={
          granularity === "weekly"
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
