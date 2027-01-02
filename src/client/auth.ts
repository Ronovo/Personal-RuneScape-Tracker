// The account routes: signing in, resetting a password, minting a plugin token, and the header's account controls.

import { escapeHtml } from './format.js';
import { fetchJson, sendJson, setToken } from './http.js';
import type { Account } from './session.js';

async function signIn(url: string, body: unknown): Promise<void> {
  const { token } = await sendJson<{ token?: string }>('POST', url, body);
  if (!token) {
    throw new Error('Sign in failed');
  }
  setToken(token);
}

export function registerAccount(username: string, password: string, question: string, answer: string): Promise<void> {
  return signIn('/api/auth/register', { username, password, question, answer });
}

export function loginAccount(username: string, password: string): Promise<void> {
  return signIn('/api/auth/login', { username, password });
}

/** Trades the one-time code the portfolio login callback put in the URL for this app's API token. */
export function portfolioLogin(code: string): Promise<void> {
  return signIn('/api/auth/portfolio', { code });
}

/** The portfolio username of a first portfolio login waiting for the player to choose an account. */
export async function portfolioPending(code: string): Promise<string> {
  return (await sendJson<{ username: string }>('POST', '/api/auth/portfolio/pending', { code })).username;
}

export function linkPortfolioAccount(code: string, username: string, password: string): Promise<void> {
  return signIn('/api/auth/portfolio/link', { code, username, password });
}

export function newPortfolioAccount(code: string): Promise<void> {
  return signIn('/api/auth/portfolio/new', { code });
}

export async function resetQuestion(username: string): Promise<string> {
  return (await sendJson<{ question: string }>('POST', '/api/auth/reset-question', { username })).question;
}

export async function resetPassword(username: string, answer: string, password: string): Promise<void> {
  await sendJson('POST', '/api/auth/reset-password', { username, answer, password });
}

export async function mintPluginToken(): Promise<string> {
  const failed = 'Could not mint a plugin token';
  const data = await fetchJson<{ token?: string }>('/api/auth/token', { method: 'POST' }, failed);
  if (!data.token) {
    throw new Error(failed);
  }
  setToken(data.token);
  return data.token;
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

export const AUTH_MESSAGE_HTML = '<p id="authMessage" class="auth-message" hidden></p>';

export function authLinksHtml(portfolio = false): string {
  return `
    <div id="authPanel" class="auth-panel">
      <span class="auth-links">
        <button id="authLoginBtn" type="button">Log in</button>
        ${portfolio ? '<button id="authPortfolioBtn" type="button">Log in with portfolio account</button>' : ''}
        <button id="authRegisterBtn" type="button">Register</button>
      </span>
      ${AUTH_MESSAGE_HTML}
    </div>`;
}

let cachedPortfolioName: Promise<string | null> | null = null;

/** The portfolio account this browser is logged in to, or null when there is none or the portfolio can't be reached. */
export function portfolioName(portfolioUrl: string): Promise<string | null> {
  cachedPortfolioName ??= (async () => {
    try {
      const res = await fetch(`${portfolioUrl}/sso/me`, { credentials: 'include', signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const { username } = (await res.json()) as { username?: unknown };
      return typeof username === 'string' && username ? username : null;
    } catch {
      return null;
    }
  })();
  return cachedPortfolioName;
}

/** Sends the browser through portfolio login, and relabels the button "Log in as <name>" once the portfolio says who that is. */
export function wirePortfolioButton(btn: HTMLElement, portfolioUrl: string): void {
  btn.addEventListener('click', () => {
    location.href = '/sso/login';
  });
  void portfolioName(portfolioUrl).then((name) => {
    if (name) {
      btn.textContent = `Log in as ${name}`;
    }
  });
}

// An RSN is claimed by syncing from the plugin while logged into that
// character - that sync carries the Jagex accountHash, which is the only
// ownership proof this app can get. There is deliberately no browser-side way
// to claim a name, so the claim is a status readout; giving it up is the one control.
export const COPY_TOKEN_LABEL = 'Copy plugin token';
export const COPY_TOKEN_BUTTON_HTML = `<button id="authCopyTokenBtn" type="button">${COPY_TOKEN_LABEL}</button>`;

export function accountChipHtml(user: Account, playingAsClaimed = false): string {
  const claimStatus = playingAsClaimed
    ? '<span class="session-claim is-claimed">Claimed</span><button id="authReleaseBtn" type="button">Release</button>'
    : '<span class="session-claim" title="Sync from the plugin while logged into this character to claim it.">Sync to claim</span>';
  return `
    <span class="session-account">Signed in as <strong>${escapeHtml(user.username)}</strong></span>
    ${COPY_TOKEN_BUTTON_HTML}
    ${claimStatus}
    <button id="authSignOutBtn" type="button">Sign out</button>`;
}
