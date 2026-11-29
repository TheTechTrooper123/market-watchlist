import {
  DISCOUNTS_SITE,
  discountQuoteUrl,
  discountReportUrl,
  loadDiscounts,
  type Discount,
} from "@/lib/discounts";
import { formatDate } from "@/lib/format";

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

function riskLabel(risk: string | null) {
  if (!risk) return null;
  const labels: Record<string, string> = {
    low: "Insolvenzrisiko gering",
    medium: "Insolvenzrisiko mittel",
    high: "Insolvenzrisiko hoch",
  };
  return labels[risk.toLowerCase()] ?? `Insolvenzrisiko: ${risk}`;
}

function DiscountCard({ item }: { item: Discount }) {
  const below = percentBelowLine(item);
  const conclusion = conclusionLabel(item.conclusion);
  const risk = riskLabel(item.bankruptcy_risk);
  const notes = [conclusion, risk].filter(Boolean).join(" · ");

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
          href={discountQuoteUrl(item.yahoo_symbol)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {item.yahoo_symbol}
        </a>
        <h3 className="discount-name">{item.name}</h3>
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
        {item.report_id ? (
          <a
            href={discountReportUrl(item.report_id)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Analyse ↗
          </a>
        ) : null}
      </div>
    </article>
  );
}

export default async function Discounts() {
  const discounts = await loadDiscounts();
  if (!discounts) return null;

  const { items, total, scan } = discounts;
  const scanParts = [
    scan ? `Scan vom ${formatDate(scan.scanDate)}` : null,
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

      {items.length > 0 ? (
        <div className="discounts-grid">
          {items.map((item) => (
            <DiscountCard key={`${item.yahoo_symbol}-${item.rank}`} item={item} />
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
