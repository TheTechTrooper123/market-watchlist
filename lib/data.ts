import snapshotJson from "@/data/watchlist.json";
import shard0 from "@/data/history/0.json";
import shard1 from "@/data/history/1.json";
import shard2 from "@/data/history/2.json";
import shard3 from "@/data/history/3.json";
import shard4 from "@/data/history/4.json";
import shard5 from "@/data/history/5.json";
import shard6 from "@/data/history/6.json";
import shard7 from "@/data/history/7.json";
import { historyShard } from "@/lib/historyShards.mjs";
import { RAW_DATA_BASE, REVALIDATE_SECONDS } from "@/lib/site";
import type { Company, History, PriceSeries, Snapshot } from "@/lib/types";

/**
 * The daily screener commits fresh JSON to the repository, so the page reads it
 * from there and revalidates in the background. The copies bundled at build time
 * are the fallback when the repository is unreachable.
 */
const bundledSnapshot = snapshotJson as unknown as Snapshot;
const bundledHistoryShards = [
  shard0,
  shard1,
  shard2,
  shard3,
  shard4,
  shard5,
  shard6,
  shard7,
] as unknown as History[];

async function loadFromRepository<T>(file: string): Promise<T | null> {
  try {
    const response = await fetch(`${RAW_DATA_BASE}/${file}`, {
      next: { revalidate: REVALIDATE_SECONDS },
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function loadSnapshot(): Promise<Snapshot> {
  const snapshot = await loadFromRepository<Snapshot>("watchlist.json");
  // A truncated or half-written file must not take the page down: without
  // criteria and stats the homepage would throw instead of showing the last good
  // build.
  if (
    !snapshot ||
    !Array.isArray(snapshot.companies) ||
    snapshot.companies.length === 0 ||
    !snapshot.criteria ||
    !snapshot.stats
  ) {
    return bundledSnapshot;
  }
  return snapshot;
}

/**
 * Monthly series of one symbol. Only its shard is loaded, so a detail page fetches
 * a few hundred KB instead of the whole history — and stays below the 2 MB limit
 * of the Next data cache. Falls back to the shard bundled at build time.
 */
export async function loadSeries(symbol: string): Promise<PriceSeries | undefined> {
  const index = historyShard(symbol);
  const shard = await loadFromRepository<History>(`history/${index}.json`);
  return shard?.series?.[symbol] ?? bundledHistoryShards[index]?.series?.[symbol];
}

/** Companies of the build-time snapshot: static params and the 404 page need them. */
export function bundledCompanies(): Company[] {
  return bundledSnapshot.companies;
}
