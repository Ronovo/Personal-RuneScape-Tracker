// Flip Helper watchlist, stored per player rather than per browser - one
// JSON file per RSN, same layout as the synced data, so the same character
// sees the same starred items on any device.

import { httpError } from './errors.js';
import { jsonFields, openStore } from './jsonStore.js';
import type { JsonStore } from './jsonStore.js';
import { storageKey } from './storageKey.js';

const MAX_WATCHLIST_ITEMS = 200;

interface Watchlist {
  itemIds: Array<number>;
}

/** Every player's watchlist, keyed by folded RSN. */
export type WatchlistStore = JsonStore<Watchlist>;

// De-dupes and drops anything that isn't a whole item id - the request body
// is untrusted JSON from the browser.
function parseItemIds(value: unknown): Array<number> {
  if (!Array.isArray(value)) {
    throw httpError('Invalid watchlist', 400);
  }
  const ids = value.filter((v): v is number => typeof v === 'number' && Number.isInteger(v));
  const unique = [...new Set(ids)];
  if (unique.length > MAX_WATCHLIST_ITEMS) {
    throw httpError(`Watchlist cannot exceed ${MAX_WATCHLIST_ITEMS} items`, 400);
  }
  return unique;
}

export function openWatchlists(dir: string): WatchlistStore {
  return openStore(dir, (raw) => ({ itemIds: parseItemIds(jsonFields(raw)?.itemIds) }));
}

export async function loadWatchlist(store: WatchlistStore, rsn: string): Promise<Array<number>> {
  return (await store.read(storageKey(rsn)))?.itemIds ?? [];
}

export async function saveWatchlist(store: WatchlistStore, rsn: string, itemIds: unknown): Promise<Array<number>> {
  const ids = parseItemIds(itemIds);
  await store.write(storageKey(rsn), { itemIds: ids });
  return ids;
}
