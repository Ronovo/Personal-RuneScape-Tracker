const FETCH_TIMEOUT_MS = 15_000;

export type UpstreamFetch = (url: string) => Promise<Response>;

/**
 * A fetch for the upstream APIs. The OSRS Wiki API etiquette asks callers to identify the app with a contact
 * method, which goes out in the User-Agent of every call.
 */
export function upstreamFetch(contact: string): UpstreamFetch {
  const headers = { 'User-Agent': `osrs-tracker (+${contact})` };
  return (url) => fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

/** An image on the OSRS Wiki, by its file name. */
export function wikiImageUrl(fileName: string): string {
  return `https://oldschool.runescape.wiki/images/${encodeURIComponent(fileName.replace(/ /g, '_'))}`;
}

// Keyed cache (e.g. by lowercased username): re-fetches once the entry is
// older than ttlMs, otherwise returns the cached value. Expired entries are
// swept on each miss, so the store only holds what was fetched within ttlMs.
export async function cachedByKey<T>(
  store: Map<string, { at: number; data: T }>,
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const cached = store.get(key);
  if (cached && Date.now() - cached.at < ttlMs) return cached.data;
  const data = await fetcher();
  const now = Date.now();
  for (const [k, entry] of store) {
    if (now - entry.at >= ttlMs) store.delete(k);
  }
  store.set(key, { at: now, data });
  return data;
}

/** One value, fetched again once it is older than ttlMs. */
export function makeCacheSlot<T>(ttlMs: number, fetcher: () => Promise<T>): () => Promise<T> {
  let entry: { at: number; data: T } | null = null;
  return async () => {
    if (entry && Date.now() - entry.at < ttlMs) {
      return entry.data;
    }
    const data = await fetcher();
    entry = { at: Date.now(), data };
    return data;
  };
}
