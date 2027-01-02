import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldName } from '../shared/names.js';

const DATA_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const DEFAULT_PORT = 4123;
const DEFAULT_WIKI_CONTACT = 'https://github.com/Ronovo/Personal-RuneScape-Tracker';

export interface RateLimitSettings {
  windowMs: number;
  /** 0 turns the limiter off. */
  max: number;
}

export interface PortfolioSettings {
  url: string;
  publicKey: string;
}

interface SharedSettings {
  port: number;
  trustProxy: number | string | null;
  /** Folded RSNs a caller without an account may read or sync. Empty means any. */
  syncAllowedRsns: ReadonlySet<string>;
  syncDir: string;
  watchlistDir: string;
  usersDir: string;
  rateLimit: RateLimitSettings;
  authRateLimit: RateLimitSettings;
  /** How the upstream APIs can reach whoever runs this server. */
  wikiContact: string;
}

/** No JWT_SECRET: no tokens and no accounts. Player data is open to read and nothing can sync. */
export interface GuestSettings extends SharedSettings {
  posture: 'guest';
}

/** JWT_SECRET and LAN_MODE: one LAN token for every player, handed to any caller, and no accounts. */
export interface LanSettings extends SharedSettings {
  posture: 'lan';
  jwtSecret: string;
}

/** JWT_SECRET alone: accounts, each with its own account token. */
export interface PublicSettings extends SharedSettings {
  posture: 'public';
  jwtSecret: string;
  portfolio: PortfolioSettings | null;
}

export type Settings = GuestSettings | LanSettings | PublicSettings;

/** Settings that contradict each other or cannot be read. The server does not start on them. */
export class SettingsError extends Error {}

type Environment = Readonly<Record<string, string | undefined>>;

// A blank line in .env is an empty string, and Number('') is 0, which the rate limiter reads as "off".
function numberOr(raw: string | undefined, fallback: number): number {
  const text = raw?.trim();
  if (!text) {
    return fallback;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : fallback;
}

function trustProxy(raw: string | undefined): number | string | null {
  const text = raw?.trim();
  if (!text) {
    return null;
  }
  return /^\d+$/.test(text) ? Number(text) : text;
}

function readLanMode(raw: string | undefined): boolean {
  const text = raw?.trim() ?? '';
  if (text === '1' || text === 'true') {
    return true;
  }
  if (text === '' || text === '0' || text === 'false') {
    return false;
  }
  throw new SettingsError('LAN_MODE must be 1 or true to turn LAN mode on, or 0, false or blank to leave it off.');
}

function readPortfolio(url: string, publicKey: string, jwtSecret: string, lanMode: boolean): PortfolioSettings | null {
  if (!url && !publicKey) {
    return null;
  }
  if (!url || !publicKey) {
    throw new SettingsError('PORTFOLIO_SSO_URL and PORTFOLIO_SSO_PUBLIC_KEY must be set together.');
  }
  if (!URL.canParse(url)) {
    throw new SettingsError('PORTFOLIO_SSO_URL is not a URL.');
  }
  if (!jwtSecret) {
    throw new SettingsError('Portfolio login needs JWT_SECRET.');
  }
  if (lanMode) {
    throw new SettingsError('Portfolio login needs accounts, and LAN_MODE has none. Unset one of them.');
  }
  return { url: url.replace(/\/+$/, ''), publicKey };
}

export function readSettings(env: Environment): Settings {
  const jwtSecret = env.JWT_SECRET?.trim() ?? '';
  const lanMode = readLanMode(env.LAN_MODE);
  if (lanMode && !jwtSecret) {
    throw new SettingsError('LAN_MODE needs JWT_SECRET.');
  }
  const portfolio = readPortfolio(
    env.PORTFOLIO_SSO_URL?.trim() ?? '', env.PORTFOLIO_SSO_PUBLIC_KEY?.trim() ?? '', jwtSecret, lanMode);

  const shared: SharedSettings = {
    port: numberOr(env.PORT, DEFAULT_PORT),
    trustProxy: trustProxy(env.TRUST_PROXY),
    syncAllowedRsns: new Set((env.SYNC_ALLOWED_USERS ?? '').split(',').flatMap((name) => foldName(name) || [])),
    syncDir: env.SYNC_DATA_DIR || path.join(DATA_ROOT, 'sync'),
    watchlistDir: env.WATCHLIST_DATA_DIR || path.join(DATA_ROOT, 'watchlist'),
    usersDir: env.USERS_DATA_DIR || path.join(DATA_ROOT, 'users'),
    rateLimit: { windowMs: numberOr(env.RATE_LIMIT_WINDOW_MS, 60_000), max: numberOr(env.RATE_LIMIT_MAX, 120) },
    authRateLimit: {
      windowMs: numberOr(env.AUTH_RATE_LIMIT_WINDOW_MS, 60_000),
      max: numberOr(env.AUTH_RATE_LIMIT_MAX, 10),
    },
    wikiContact: env.WIKI_API_CONTACT?.trim() || DEFAULT_WIKI_CONTACT,
  };

  if (!jwtSecret) {
    return { ...shared, posture: 'guest' };
  }
  if (lanMode) {
    return { ...shared, posture: 'lan', jwtSecret };
  }
  return { ...shared, posture: 'public', jwtSecret, portfolio };
}
