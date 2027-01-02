// Calls to this app's own API, and the API token they carry.

import { UNAUTHORIZED } from '../shared/api.js';
import { storageGet, storageRemove, storageSet } from './format.js';

const API_TOKEN_KEY = 'osrs_api_token';

export const UNAUTHORIZED_HINT =
  'Unauthorized. Sign in on this site, or open the tracker on your LAN host to pick up its API token.';

/** The API token this browser holds: an account token after a sign-in, or the LAN token on a LAN host. */
export function getToken(): string {
  return storageGet('local', API_TOKEN_KEY)?.trim() ?? '';
}

/** Keeps the token, or forgets it when given an empty one. */
export function setToken(token: string): void {
  const trimmed = token.trim();
  if (trimmed) {
    storageSet('local', API_TOKEN_KEY, trimmed);
  } else {
    storageRemove('local', API_TOKEN_KEY);
  }
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type ApiRequest = { method?: string; headers?: Record<string, string>; body?: string };

function reasonOf(data: unknown): unknown {
  return typeof data === 'object' && data !== null && 'error' in data ? data.error : undefined;
}

/**
 * Calls this app's API with the API token and returns the answer's data. A failed answer throws an ApiError
 * carrying the server's reason, or `errorText` when it gave none.
 */
export async function fetchJson<T>(url: string, init: ApiRequest = {}, errorText = 'Request failed'): Promise<T> {
  const token = getToken();
  const res = await fetch(url, {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new Error(
      'Server returned HTML instead of JSON. Stop the running tracker, run npm start again, then retry.',
    );
  }
  const data: unknown = await res.json();
  if (res.ok) {
    return data as T;
  }
  const reason = reasonOf(data);
  // A bare "Unauthorized" means the API token is missing or stale; a specific reason, such as a wrong password,
  // is shown as the server wrote it.
  if (res.status === 401 && (reason === undefined || reason === UNAUTHORIZED)) {
    throw new ApiError(UNAUTHORIZED_HINT, 401);
  }
  throw new ApiError(typeof reason === 'string' && reason ? reason : errorText, res.status);
}

/** Sends `body` to this app's API as JSON. */
export function sendJson<T>(method: 'POST' | 'PUT', url: string, body: unknown, errorText?: string): Promise<T> {
  return fetchJson<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, errorText);
}
