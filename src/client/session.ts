// Who this browser is to the server: the posture the server runs in, the account signed in, and the player it
// is "Playing as". The name played as is not authentication. It is a name kept in localStorage so the Flip
// watchlist and bankroll have something to be keyed by and the player boxes can fill themselves in.

import { foldName } from '../shared/names.js';
import { safeJsonParse, storageGet, storageRemove, storageSet } from './format.js';
import { ApiError, fetchJson, getToken, sendJson, setToken } from './http.js';

export type Posture =
  | { mode: 'guest' }
  /** `lanToken` is the LAN token this host mints. The browser stores it, so no one has to paste it. */
  | { mode: 'lan'; lanToken: string }
  /** The only posture with accounts. `portfolioUrl` is there when the server offers portfolio login. */
  | { mode: 'public'; portfolioUrl?: string };

export type Account = {
  id: string;
  username: string;
  rsns: string[];
};

export type Session = {
  posture: Posture;
  account: Account | null;
  playingAs: string | null;
  /** True when the account holds the claim on the RSN it is playing as. */
  claimed: boolean;
};

const PLAYING_AS_KEY = 'osrs_current_user';
const KNOWN_PLAYERS_KEY = 'osrs_known_users';
const KNOWN_PLAYERS_MAX = 15;
const GUEST_BUCKET = '_guest_';

/** Fired whenever the session changes; every page re-reads its per-player state. */
export const SESSION_CHANGE_EVENT = 'osrs-session-change';

export function emitSessionChange(): void {
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

// What a page assumes when /api/auth/status can't be read.
const GUEST_POSTURE: Posture = { mode: 'guest' };

function parsePosture(body: unknown): Posture {
  if (typeof body !== 'object' || body === null || !('mode' in body)) {
    return GUEST_POSTURE;
  }
  if (body.mode === 'lan' && 'lanToken' in body && typeof body.lanToken === 'string') {
    return { mode: 'lan', lanToken: body.lanToken };
  }
  if (body.mode === 'public') {
    return 'portfolioUrl' in body && typeof body.portfolioUrl === 'string'
      ? { mode: 'public', portfolioUrl: body.portfolioUrl }
      : { mode: 'public' };
  }
  return GUEST_POSTURE;
}

async function readPosture(): Promise<Posture> {
  const res = await fetch('/api/auth/status');
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok || !contentType.includes('application/json')) {
    throw new Error('The server did not say what posture it runs in');
  }
  return parsePosture(await res.json());
}

let postureRead: Promise<Posture> | null = null;

/** Read once for the page. A read that fails answers as a guest and is not kept, so the next call asks again. */
export function loadPosture(): Promise<Posture> {
  postureRead ??= readPosture().catch(() => {
    postureRead = null;
    return GUEST_POSTURE;
  });
  return postureRead;
}

async function fetchAccount(): Promise<Account | null> {
  try {
    return await fetchJson<Account>('/api/auth/me');
  } catch (error) {
    if (error instanceof ApiError) {
      return null;
    }
    throw error;
  }
}

export function playingAs(): string | null {
  return storageGet('local', PLAYING_AS_KEY) || null;
}

function holdsClaim(holder: Account | null, rsn: string | null): boolean {
  if (!holder || !rsn) return false;
  const key = foldName(rsn);
  return holder.rsns.some((claimed) => claimed === key);
}

/** Works out who this browser is. A LAN host's browser picks up the LAN token here, unless it already holds a token. */
export async function loadSession(): Promise<Session> {
  const posture = await loadPosture();
  if (posture.mode === 'lan' && !getToken()) {
    setToken(posture.lanToken);
  }
  const account = posture.mode === 'public' && getToken() ? await fetchAccount() : null;
  const rsn = playingAs();
  return { posture, account, playingAs: rsn, claimed: holdsClaim(account, rsn) };
}

/** True when this browser holds an account token. A LAN host's browser holds the LAN token, which has no account. */
export async function hasAccountToken(): Promise<boolean> {
  return Boolean(getToken()) && (await loadPosture()).mode === 'public';
}

export function signOut(): void {
  setToken('');
  emitSessionChange();
}

/**
 * Gives up the account's claim on `rsn`, the name the header shows it playing as. The server deletes that
 * player's synced data and watchlist, and whoever syncs as that name next claims it. The caller announces the
 * change, once it has its own message ready.
 */
export async function releasePlayingAs(rsn: string): Promise<void> {
  await sendJson('POST', '/api/auth/release', { rsn }, 'Could not release that name');
}

export function stopPlayingAs(): void {
  storageRemove('local', PLAYING_AS_KEY);
  emitSessionChange();
}

/** Fills a player box with the name being played as, now and each time that name changes. */
export function followPlayingAs(input: HTMLInputElement): void {
  let shown: string | null = null;
  const fill = (): void => {
    const rsn = playingAs();
    if (rsn && rsn !== shown) {
      input.value = rsn;
    }
    shown = rsn;
  };
  fill();
  window.addEventListener(SESSION_CHANGE_EVENT, fill);
}

export function knownPlayers(): string[] {
  return safeJsonParse<string[]>(storageGet('local', KNOWN_PLAYERS_KEY), []);
}

export function playAs(name: string): void {
  const rsn = name.trim();
  if (!rsn) return;
  storageSet('local', PLAYING_AS_KEY, rsn);

  const known = [rsn, ...knownPlayers().filter((n) => n.toLowerCase() !== rsn.toLowerCase())].slice(0, KNOWN_PLAYERS_MAX);
  storageSet('local', KNOWN_PLAYERS_KEY, JSON.stringify(known));

  emitSessionChange();
}

export function playerKey(prefix: string): string {
  return `${prefix}::${playingAs() || GUEST_BUCKET}`;
}
