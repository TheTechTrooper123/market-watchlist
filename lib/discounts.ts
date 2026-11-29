/**
 * "Today's Discounts" of the external Stock Screener. The publishable key is
 * the one shipped in that site's public client; the RPC is read-only.
 */
export const DISCOUNTS_SITE = "https://stock-screener.avramovioan.workers.dev";

const SUPABASE_URL = "https://pkfptuwwgyvjxvumqika.supabase.co";
const SUPABASE_KEY = "sb_publishable_g6exJJwqptoa_kFUX55m6g_Rgds4hpz";
const MAX_DISCOUNTS = 6;

export type Discount = {
  rank: number;
  security_id: string | null;
  yahoo_symbol: string;
  name: string;
  exchange_name: string;
  country: string;
  close: number;
  currency: string;
  session_date: string | null;
  line3_end: number;
  line4_end: number;
  since_date: string | null;
  conclusion: string | null;
  bankruptcy_risk: string | null;
  report_id: string | null;
  data_freshness: string | null;
  reached_line4: boolean;
  withheld: boolean;
};

export type DiscountScan = {
  scanDate: string;
  /** ISO timestamp when the scan started, when the source reports it. */
  startedAt: string | null;
  /** ISO timestamp when the scan finished. */
  finishedAt: string | null;
  evaluated: number;
  total: number;
};

export type DiscountsResult = {
  items: Discount[];
  total: number;
  scan: DiscountScan | null;
};

type ScanStatus = {
  last_attempted?: { started_at?: string | null; scan_date_local?: string | null } | null;
  last_successful?: {
    finished_at?: string | null;
    scan_date_local?: string | null;
  } | null;
  latest_published?: {
    scan_date_local?: string | null;
    coverage?: {
      candidates?: { processed?: number; total?: number } | null;
    } | null;
  } | null;
};

async function rpc<T>(fn: string, body: unknown): Promise<T | null> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    next: { revalidate: 900 },
  });

  if (!response.ok) return null;
  return (await response.json()) as T;
}

function buildScan(status: ScanStatus | null): DiscountScan | null {
  const published = status?.latest_published;
  const candidates = published?.coverage?.candidates;
  const scanDate =
    published?.scan_date_local ??
    status?.last_successful?.finished_at?.slice(0, 10) ??
    "";

  if (!scanDate) return null;
  const finishedAt = status?.last_successful?.finished_at ?? null;
  const startedAt =
    status?.last_attempted?.scan_date_local === scanDate
      ? (status?.last_attempted?.started_at ?? null)
      : null;

  return {
    scanDate,
    startedAt,
    finishedAt,
    evaluated: candidates?.processed ?? 0,
    total: candidates?.total ?? 0,
  };
}

/** Returns null when the source is unavailable, so the page can hide the block. */
export async function loadDiscounts(): Promise<DiscountsResult | null> {
  try {
    const [feed, status] = await Promise.all([
      rpc<Discount[]>("todays_discounts_feed", { p_mode: "worldwide" }),
      rpc<ScanStatus>("scan_status", {}),
    ]);

    if (!Array.isArray(feed)) return null;

    const visible = feed.filter(
      (item) =>
        item &&
        !item.withheld &&
        typeof item.close === "number" &&
        typeof item.line3_end === "number" &&
        typeof item.line4_end === "number",
    );

    return {
      items: visible.slice(0, MAX_DISCOUNTS),
      total: visible.length,
      scan: buildScan(status),
    };
  } catch {
    return null;
  }
}

/** Quote page of one discount at the external screener (`symbol`, plus `sid` when known). */
export function discountQuoteUrl(symbol: string, securityId?: string | null) {
  const query = new URLSearchParams({ symbol });
  if (securityId) query.set("sid", securityId);
  return `${DISCOUNTS_SITE}/quotes?${query.toString()}`;
}

export function discountReportUrl(reportId: string) {
  return `${DISCOUNTS_SITE}/research/${encodeURIComponent(reportId)}`;
}
