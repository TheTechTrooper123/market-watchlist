"use client";

import { useEffect, useRef, useState } from "react";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { formatPrice } from "@/lib/format";
import type { PriceSeries } from "@/lib/types";

type Mode = "candles" | "area";

type Props = {
  /** Monthly OHLC candles with their Unix timestamps. */
  series: PriceSeries;
  currency: string;
};

/** Hex colours can be extended with an alpha suffix; other formats are kept. */
function withAlpha(color: string, alpha: string) {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

/** Client-side interactive chart; the page itself stays server-rendered. */
export default function PriceChart({ series, currency }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const areaRef = useRef<ISeriesApi<"Area"> | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [mode, setMode] = useState<Mode>("candles");

  useEffect(() => {
    const container = containerRef.current;
    if (!container || series.c.length < 2) return;

    const styles = getComputedStyle(container);
    const color = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    const up = color("--up", "#3fb950");
    const down = color("--down", "#f2555a");
    const border = color("--border", "#1d2b38");
    const muted = color("--muted", "#8494a4");
    const rising = series.c[series.c.length - 1] >= series.c[0];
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
    chartRef.current = chart;

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderUpColor: up,
      borderDownColor: down,
      wickUpColor: up,
      wickDownColor: down,
      priceLineVisible: false,
    });
    candles.setData(
      series.t.map((time, index) => ({
        time: time as UTCTimestamp,
        open: series.o[index],
        high: series.h[index],
        low: series.l[index],
        close: series.c[index],
      })),
    );
    candleRef.current = candles;

    const area = chart.addSeries(AreaSeries, {
      lineColor: line,
      topColor: withAlpha(line, "33"),
      bottomColor: withAlpha(line, "00"),
      lineWidth: 2,
      priceLineVisible: false,
      visible: false,
    });
    area.setData(
      series.t.map((time, index) => ({
        time: time as UTCTimestamp,
        value: series.c[index],
      })),
    );
    areaRef.current = area;

    chart.timeScale().fitContent();

    return () => {
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      areaRef.current = null;
    };
  }, [series, currency]);

  useEffect(() => {
    areaRef.current?.applyOptions({ visible: mode === "area" });
    candleRef.current?.applyOptions({ visible: mode === "candles" });
  }, [mode]);

  return (
    <div className="chart">
      <div className="chart-toolbar">
        <div className="chart-toggle" role="group" aria-label="Darstellung">
          <button
            type="button"
            aria-pressed={mode === "candles"}
            onClick={() => setMode("candles")}
          >
            Kerzen
          </button>
          <button
            type="button"
            aria-pressed={mode === "area"}
            onClick={() => setMode("area")}
          >
            Fläche
          </button>
        </div>
      </div>
      <div
        ref={containerRef}
        className="chart-canvas"
        role="img"
        aria-label={
          mode === "candles"
            ? "Monatskerzen der letzten zehn Jahre"
            : "Kursverlauf der letzten zehn Jahre als Fläche"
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
