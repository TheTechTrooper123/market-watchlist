import Link from "next/link";
import {
  DISCOUNTS_SITE,
  discountQuoteUrl,
  discountReportUrl,
  loadDiscounts,
  type Discount,
} from "@/lib/discounts";
import { daysSince, formatClock, formatDate, formatZone, todayIso } from "@/lib/format";

function money(value: number, currency: string) {
  return `${value.toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function percentBelowLine(item: Discount) {
  if (item.line3_end <= 0 || item.close > item.line3_end) return null;
  return ((item.line3_end - item.close) / item.line3_end) * 100;
}

function conclusionLabel(conclusion: string | null) {
  if (!conclusion) return null;
  return /^meets these two fundamental checks/i.test(conclusion)
    ? "Fundamentale Prüfungen bestanden"
    : null;
}

/** "09:00–09:32 Uhr MEZ", or just the finish time when the start is unknown. */
function scanTime(scan: { startedAt: string | null; finishedAt: string | null }) {
  const { startedAt, finishedAt } = scan;
  if (!finishedAt) {
    return startedAt ? `${formatClock(startedAt)} Uhr ${formatZone(startedAt)}` : null;
  }

  const zone = formatZone(finishedAt);
  const range = startedAt
    ? `${formatClock(startedAt)}–${formatClock(finishedAt)}`
    : formatClock(finishedAt);
  return `${range} Uhr${zone ? ` ${zone}` : ""}`;
}

function riskLabel(risk: string | null) {
  if (!risk) return null;
  const labels: Record<string, string> = {
    low: "Insolvenzrisiko gering",
    medium: "Insolvenzrisiko mittel",
    high: "Insolvenzrisiko hoch",
  };
  return labels[risk.toLowerCase()] ?? `Insolvenzrisiko: ${risk}`;
}

function companyPath(symbol: string) {
  return `/u/${encodeURIComponent(symbol)}`;
}

function DiscountCard({ item, inWatchlist }: { item: Discount; inWatchlist: boolean }) {
  const below = percentBelowLine(item);
  const conclusion = conclusionLabel(item.conclusion);
  const risk = riskLabel(item.bankruptcy_risk);
  const notes = [conclusion, risk].filter(Boolean).join(" · ");
  const quoteUrl = discountQuoteUrl(item.yahoo_symbol, item.security_id);

  return (
    <article className="discount-card">
      <div className="discount-card-top">
        <span className="discount-rank">Rang #{item.rank}</span>
        {below != null ? (
          <span className="discount-percent">
            {below.toLocaleString("de-DE", {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            })}{" "}
            % unter −3
          </span>
        ) : null}
      </div>

      <div>
        <a
          className="discount-symbol"
          href={quoteUrl}
          target="_blank"
          rel="noopener noreferrer"
          title="Auf dem Stock Screener öffnen"
        >
          {item.yahoo_symbol}
        </a>
        <h3 className="discount-name">
          {inWatchlist ? (
            <Link href={companyPath(item.yahoo_symbol)} title="In der Watchlist öffnen">
              {item.name}
            </Link>
          ) : (
            item.name
          )}
        </h3>
        <div className="discount-meta">
          {item.exchange_name} · {item.country} · Schluss {formatDate(item.session_date ?? "")}
        </div>
      </div>

      <dl className="discount-figures">
        <div>
          <dt>Kurs</dt>
          <dd>{money(item.close, item.currency)}</dd>
        </div>
        <div>
          <dt>−3-Linie</dt>
          <dd>{money(item.line3_end, item.currency)}</dd>
        </div>
        <div>
          <dt>−4-Linie</dt>
          <dd>{money(item.line4_end, item.currency)}</dd>
        </div>
      </dl>

      {notes ? <p className="discount-note">{notes}</p> : null}

      <div className="discount-card-foot">
        <span>seit {formatDate(item.since_date ?? "")}</span>
        {item.reached_line4 ? <span>−4 erreicht</span> : null}
        <span className="discount-links">
          {inWatchlist ? <Link href={companyPath(item.yahoo_symbol)}>Details →</Link> : null}
          <a href={quoteUrl} target="_blank" rel="noopener noreferrer">
            Quotes ↗
          </a>
          {item.report_id ? (
            <a
              href={discountReportUrl(item.report_id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Analyse ↗
            </a>
          ) : null}
        </span>
      </div>
    </article>
  );
}

export default async function Discounts({ symbols = [] }: { symbols?: string[] }) {
  const discounts = await loadDiscounts();
  if (!discounts) return null;

  const watchlist = new Set(symbols);

  const { items, total, scan } = discounts;
  const time = scan ? scanTime(scan) : null;
  const scanAge = scan ? daysSince(scan.scanDate, todayIso()) : 0;
  const scanLabel = scan
    ? `Scan vom ${formatDate(scan.scanDate)}${time ? `, ${time}` : ""}`
    : null;
  const scanParts = [
    scanLabel,
    scan && scan.total > 0 ? `${scan.evaluated} von ${scan.total} geprüft` : null,
  ].filter(Boolean);

  return (
    <section className="discounts" aria-labelledby="discounts-heading">
      <div className="discounts-head">
        <div>
          <div className="discounts-kicker">Stock Screener</div>
          <h2 id="discounts-heading">Today&apos;s Discounts</h2>
          <p className="discounts-sub">
            {items.length > 0
              ? `${items.length}${total > items.length ? ` von ${total}` : ""} unter der −3-Linie`
              : "Heute kein Unternehmen unter der −3-Linie"}
            {scanParts.length > 0 ? ` · ${scanParts.join(" · ")}` : ""}
          </p>
        </div>
        <a
          className="discounts-source"
          href={DISCOUNTS_SITE}
          target="_blank"
          rel="noopener noreferrer"
        >
          Zur Quelle ↗
        </a>
      </div>

      {scan && scanAge > 0 ? (
        <p className="discounts-alert" role="status">
          <strong>Scan nicht von heute</strong>
          <span>
            Der veröffentlichte Scan stammt vom {formatDate(scan.scanDate)} —{" "}
            {scanAge === 1 ? "vor einem Tag" : `vor ${scanAge} Tagen`}. Die Kurse unten
            sind entsprechend älter.
          </span>
        </p>
      ) : null}

      {items.length > 0 ? (
        <div className="discounts-grid">
          {items.map((item) => (
            <DiscountCard
              key={`${item.yahoo_symbol}-${item.rank}`}
              item={item}
              inWatchlist={watchlist.has(item.yahoo_symbol)}
            />
          ))}
        </div>
      ) : (
        <p className="discounts-empty">
          Der letzte Scan fand keinen Schlusskurs auf oder unter der −3-Linie.
        </p>
      )}

      <p className="discounts-foot">
        Daten und KI-Einschätzungen:{" "}
        <a href={DISCOUNTS_SITE} target="_blank" rel="noopener noreferrer">
          Avramovioan Stock Screener
        </a>{" "}
        · keine Anlageberatung.
      </p>
    </section>
  );
}
