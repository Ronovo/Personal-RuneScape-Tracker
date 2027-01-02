// The state kept per "Playing as" name: the Flip watchlist and the bankroll.

import { safeJsonParse, storageGet, storageSet } from './format.js';
import { ApiError, fetchJson, sendJson } from './http.js';
import { hasAccountToken, playerKey, playingAs } from './session.js';

const BANKROLL_KEY = 'osrs_bankroll';
const BANKROLL_SAVED_KEY = 'osrs_bankroll_saved_at';
const BANKROLL_PREFIX = `${BANKROLL_KEY}::`;
const BANKROLL_SAVED_PREFIX = `${BANKROLL_SAVED_KEY}::`;

/** Fired when a merge with the account changed a bankroll this browser keeps. */
export const BANKROLL_CHANGE_EVENT = 'osrs-bankroll-change';

// Starred Flip Helper items. Stored server-side per character (keyed by the
// "Playing as" name) so the same name sees the same watchlist on any device
// or browser - not just the one that starred it. A guest (no name set) has
// no server identity to key by, so falls back to a browser-local list.
let watchlistCache: number[] = [];
// The name whose list watchlistCache holds (null for the guest list).
let watchlistOwner: string | null = null;

function guestWatchlist(): number[] {
  return safeJsonParse<number[]>(storageGet('local', playerKey('osrs_flip_watchlist')), []);
}

export function getWatchlist(): number[] {
  return watchlistCache;
}

function refused(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

/**
 * A read the server refuses blanks the list. A read that fails any other way keeps the list already held for
 * that name, and an answer that arrives after the name changed is dropped.
 */
export async function loadWatchlist(): Promise<number[]> {
  const rsn = playingAs();
  if (!rsn) {
    watchlistCache = guestWatchlist();
    watchlistOwner = null;
    return watchlistCache;
  }

  const answer = await fetchJson<{ itemIds?: number[] }>(`/api/watchlist/${encodeURIComponent(rsn)}`).then(
    (data) => (Array.isArray(data.itemIds) ? data.itemIds : []),
    (error: unknown) => (refused(error) || watchlistOwner !== rsn ? [] : watchlistCache),
  );
  if (playingAs() !== rsn) {
    return watchlistCache;
  }
  watchlistCache = answer;
  watchlistOwner = rsn;
  return watchlistCache;
}

function saveFailure(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'Your watchlist was not saved: the server could not be reached.';
  }
  return refused(error) ? 'Your watchlist was not saved. Sign in again to keep it.' : 'Your watchlist was not saved.';
}

/** `onFail` hears why the server didn't keep the change; the list here has it either way. */
export function toggleWatchlist(id: number, onFail: (message: string) => void = () => {}): number[] {
  const numId = Number(id);
  watchlistCache = watchlistCache.includes(numId)
    ? watchlistCache.filter((x) => x !== numId)
    : [numId, ...watchlistCache];

  const rsn = playingAs();
  if (!rsn) {
    storageSet('local', playerKey('osrs_flip_watchlist'), JSON.stringify(watchlistCache));
    return watchlistCache;
  }

  sendJson('PUT', `/api/watchlist/${encodeURIComponent(rsn)}`, { itemIds: watchlistCache })
    .catch((error: unknown) => onFail(saveFailure(error)));

  return watchlistCache;
}

export function getBankroll(): number {
  const n = Number(storageGet('local', playerKey(BANKROLL_KEY)));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function setBankroll(n: number): number {
  const value = Number(n);
  if (!Number.isFinite(value) || value < 0) return getBankroll();
  // Only a real change is stamped, so opening Flip can't make a stale bankroll look newer than another device's.
  if (value === getBankroll()) return value;
  storageSet('local', playerKey(BANKROLL_KEY), String(value));
  storageSet('local', playerKey(BANKROLL_SAVED_KEY), String(Date.now()));
  void syncBankrolls();
  return value;
}

type SavedBankroll = { value: number; savedAt: number };

function localBankrolls(): Record<string, SavedBankroll> {
  const bankrolls: Record<string, SavedBankroll> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(BANKROLL_PREFIX)) continue;
      const bucket = key.slice(BANKROLL_PREFIX.length);
      const value = Number(storageGet('local', key));
      if (!Number.isFinite(value) || value < 0) continue;
      bankrolls[bucket] = { value, savedAt: Number(storageGet('local', BANKROLL_SAVED_PREFIX + bucket)) || 0 };
    }
  } catch {
    // Storage blocked - nothing local to send.
  }
  return bankrolls;
}

/**
 * Merges this browser's bankrolls with the signed-in account's, newer value
 * per player winning, so a bankroll set on one device shows up on the others.
 * Resolves true when a local value changed. Without an account token the
 * server answers 401 and nothing changes.
 */
export async function syncBankrolls(): Promise<boolean> {
  if (!(await hasAccountToken())) return false;
  let changed = false;
  try {
    const local = localBankrolls();
    const data = await sendJson<{ bankrolls?: Record<string, SavedBankroll> }>('POST', '/api/auth/bankrolls', { bankrolls: local });
    if (!data.bankrolls) return false;
    for (const [bucket, entry] of Object.entries(data.bankrolls)) {
      if (local[bucket]?.value === entry.value) continue;
      storageSet('local', BANKROLL_PREFIX + bucket, String(entry.value));
      storageSet('local', BANKROLL_SAVED_PREFIX + bucket, String(entry.savedAt));
      changed = true;
    }
  } catch {
    // Refused or unreachable - the local values stand until the next sync.
  }
  return changed;
}
