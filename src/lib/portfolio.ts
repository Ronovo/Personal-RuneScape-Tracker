import { createHash, createPublicKey, randomBytes, timingSafeEqual } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { Request, Response } from 'express';
import { jwtVerify } from 'jose';
import { sendSignedIn } from './auth.js';
import { readCredentials } from './authRoutes.js';
import { httpError } from './errors.js';
import { readBody } from './jsonStore.js';
import type { Settings } from './settings.js';
import { present } from './accounts.js';
import type { Accounts } from './accounts.js';

// Log in with a portfolio account. /sso/login sends the browser to the
// portfolio, which posts a short-lived RS256 token back to /sso/callback. The
// browser keeps a secret in a cookie and the token carries the secret's hash,
// the state, so a token only works in the browser that asked for it. When
// a tracker account is linked to that portfolio account, the callback hands the
// page a one-time code in its URL (?portfolio=), which the page trades at
// /api/auth/portfolio for this app's own API token. The first time, it sends
// the page to link.html with a different code (?link=) instead, where the
// player links an account they already have or makes a new one. The two names
// differ because every page's chrome script consumes ?portfolio=. A callback
// that fails sends the browser to login.html with the reason in ?error=.

const APP_ID = 'osrs-tracker';
const ISSUER = 'portfolio';
const STATE_COOKIE = 'osrs_tracker_sso_state';
const LOGIN_TTL_MS = 10 * 60 * 1000;
const EXPIRED_LOGIN = 'Your portfolio login expired. Try again.';
const REJECTED_LOGIN = "That portfolio login didn't check out. Try again.";

interface PendingLogin {
  userId: string;
  expires: number;
}

interface PendingChoice {
  sub: string;
  name: string;
  expires: number;
}

export interface PortfolioRoutes {
  ssoLogin: (req: Request, res: Response) => void;
  ssoCallback: (req: Request, res: Response) => Promise<void>;
  authPortfolio: (req: Request, res: Response) => Promise<void>;
  authPortfolioPending: (req: Request, res: Response) => void;
  authPortfolioLink: (req: Request, res: Response) => Promise<void>;
  authPortfolioNew: (req: Request, res: Response) => Promise<void>;
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function newCode<T extends { expires: number }>(pending: Map<string, T>, entry: T): string {
  const now = Date.now();
  for (const [code, held] of pending) {
    if (held.expires <= now) pending.delete(code);
  }
  const code = randomBytes(24).toString('base64url');
  pending.set(code, entry);
  return code;
}

function readCode(req: Request): string {
  const code = (req.body as Record<string, unknown> | undefined)?.code;
  return typeof code === 'string' ? code : '';
}

function stateFor(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function loginFailed(res: Response, message: string): void {
  res.redirect(`/login.html?${new URLSearchParams({ error: message }).toString()}`);
}

/** The portfolio login routes, or null when this server is not set up for it. */
export function portfolioRoutes(settings: Settings, accounts: Accounts): PortfolioRoutes | null {
  if (settings.posture !== 'public' || settings.portfolio === null) {
    return null;
  }
  const { jwtSecret, portfolio } = settings;
  const pendingLogins = new Map<string, PendingLogin>();
  const pendingChoices = new Map<string, PendingChoice>();
  let parsedKey: KeyObject | undefined;

  // Parsed on first use, so a key that is not a key fails that login instead of stopping the server.
  function publicKey(): KeyObject {
    parsedKey ??= createPublicKey({ key: Buffer.from(portfolio.publicKey, 'base64'), format: 'der', type: 'spki' });
    return parsedKey;
  }

  function ssoLogin(req: Request, res: Response): void {
    const secret = randomBytes(32).toString('base64url');
    res.cookie(STATE_COOKIE, secret, { httpOnly: true, sameSite: 'lax', path: '/sso', maxAge: LOGIN_TTL_MS, secure: req.secure });
    const query = new URLSearchParams({ app: APP_ID, return: `${req.protocol}://${req.get('host')}/sso/callback`, state: stateFor(secret) });
    res.redirect(`${portfolio.url}/sso/authorize?${query.toString()}`);
  }

  async function ssoCallback(req: Request, res: Response): Promise<void> {
    const secret = readCookie(req, STATE_COOKIE);
    res.clearCookie(STATE_COOKIE, { path: '/sso' });
    const { state, token } = (req.body ?? {}) as Record<string, unknown>;
    if (!secret || typeof state !== 'string' || !sameString(stateFor(secret), state)) {
      loginFailed(res, EXPIRED_LOGIN);
      return;
    }

    let payload;
    try {
      ({ payload } = await jwtVerify(typeof token === 'string' ? token : '', publicKey(), {
        algorithms: ['RS256'], audience: APP_ID, issuer: ISSUER, requiredClaims: ['exp', 'sub'],
      }));
    } catch {
      loginFailed(res, REJECTED_LOGIN);
      return;
    }
    if (typeof payload.sub !== 'string' || !payload.sub || payload.state !== state) {
      loginFailed(res, REJECTED_LOGIN);
      return;
    }

    const expires = Date.now() + LOGIN_TTL_MS;
    const user = await accounts.getUserByPortfolioSub(payload.sub);
    if (user) {
      res.redirect(`/?portfolio=${newCode(pendingLogins, { userId: user.id, expires })}`);
      return;
    }
    const name = typeof payload.name === 'string' ? payload.name : '';
    res.redirect(`/link.html?link=${newCode(pendingChoices, { sub: payload.sub, name, expires })}`);
  }

  async function authPortfolio(req: Request, res: Response): Promise<void> {
    const code = readCode(req);
    const login = pendingLogins.get(code);
    if (!login || login.expires <= Date.now()) {
      throw httpError('Portfolio login expired. Log in with your portfolio account again.', 400);
    }
    pendingLogins.delete(code);
    await sendSignedIn(jwtSecret, res, present(await accounts.records.read(login.userId)));
  }

  function heldChoice(req: Request): { code: string; choice: PendingChoice } {
    const code = readCode(req);
    const choice = pendingChoices.get(code);
    if (!choice || choice.expires <= Date.now()) {
      throw httpError('Log in with your portfolio account again.', 400);
    }
    return { code, choice };
  }

  /** The portfolio username waiting for the player to choose an account. */
  function authPortfolioPending(req: Request, res: Response): void {
    res.json({ username: heldChoice(req).choice.name });
  }

  async function authPortfolioLink(req: Request, res: Response): Promise<void> {
    const { code, choice } = heldChoice(req);
    const { username, password } = readCredentials(readBody(req.body));
    const user = await accounts.loginUser(username, password);
    const linked = await accounts.linkPortfolio(user.id, choice.sub);
    pendingChoices.delete(code);
    await sendSignedIn(jwtSecret, res, linked);
  }

  async function authPortfolioNew(req: Request, res: Response): Promise<void> {
    const { code, choice } = heldChoice(req);
    // Used up before the first await, so a second click can't make a second account.
    pendingChoices.delete(code);
    await sendSignedIn(jwtSecret, res, await accounts.portfolioUser(choice.sub, choice.name));
  }

  return { ssoLogin, ssoCallback, authPortfolio, authPortfolioPending, authPortfolioLink, authPortfolioNew };
}
