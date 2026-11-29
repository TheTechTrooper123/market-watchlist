/**
 * The monthly series are written as shards so that neither a detail page nor the
 * Next data cache has to handle one 2 MB file: eight files stay around 200 KB
 * each, well below Next's 2 MB fetch-cache limit. The screener writes the files,
 * the page reads the one that belongs to its symbol — both use this rule.
 */

export const HISTORY_SHARDS = 8;

/** Shard index of a symbol; stable across screener and page. */
export function historyShard(symbol) {
  let hash = 0;
  for (let index = 0; index < symbol.length; index++) {
    hash = (hash * 31 + symbol.charCodeAt(index)) >>> 0;
  }
  return hash % HISTORY_SHARDS;
}
