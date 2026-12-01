const nf = new Intl.NumberFormat("de-DE");

export function formatInteger(value: number) {
  return nf.format(value);
}

export function formatMarketCap(usd: number) {
  // From 999.5bn on, rounding in billions would print "1.000 Mrd. $"; the
  // trillion form is the honest label for those values.
  if (usd >= 999.5e9) return `${(usd / 1e12).toFixed(2).replace(".", ",")} Bio. $`;
  return `${nf.format(Math.round(usd / 1e9))} Mrd. $`;
}

export function formatPrice(price: number | null, currency: string) {
  if (price == null) return "—";
  const digits = price >= 1000 ? 0 : price >= 10 ? 2 : 3;
  return `${price.toLocaleString("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} ${currency}`;
}

export function formatPct(value: number | null) {
  if (value == null || Number.isNaN(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2).replace(".", ",")} %`;
}

export function formatDate(iso: string) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const isoDayFormat = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's calendar date in Germany as ISO `YYYY-MM-DD`. */
export function todayIso() {
  const parts = isoDayFormat.formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Whole days from `iso` to `today`, or 0 for unknown or future dates. */
export function daysSince(iso: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 0;
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000,
  );
  return Number.isFinite(days) && days > 0 ? days : 0;
}

const clockFormat = new Intl.DateTimeFormat("de-DE", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Berlin",
});

const zoneFormat = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  timeZoneName: "short",
});

/** Wall clock in Germany for an ISO timestamp, e.g. "09:32". */
export function formatClock(iso: string) {
  if (!iso) return "—";
  return clockFormat.format(new Date(iso));
}

/** German zone abbreviation of a timestamp, e.g. "MEZ". */
export function formatZone(iso: string) {
  if (!iso) return "";
  return (
    zoneFormat
      .formatToParts(new Date(iso))
      .find((part) => part.type === "timeZoneName")?.value ?? ""
  );
}

/** Direction of a daily change, used as CSS modifier. */
export function changeTone(changePct: number | null): "up" | "down" | "flat" {
  if (changePct == null) return "flat";
  if (changePct > 0) return "up";
  if (changePct < 0) return "down";
  return "flat";
}
