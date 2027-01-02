import type { Request, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import type { AccountRecord } from './accounts.js';

// Every API token is a JWT signed with JWT_SECRET. Two kinds:
//   - LAN token ({ scope: 'all' }, no sub): any player, no account, no expiry, byte-identical every mint.
//     Only honoured in LAN posture.
//   - account token ({ sub: account id }): one account and the RSNs it has claimed, 90 days.

// The tracker's own number: a login in ronovo_portfolio_auth lasts 30 days.
const ACCOUNT_TOKEN_TTL = '90d';
const LAN_CLAIMS = { typ: 'api', scope: 'all' } as const;

export type TokenClaims =
  | { kind: 'lan' }
  | { kind: 'account'; accountId: string; version: number };

function signingKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Bearer ')) {
    return undefined;
  }
  const token = header.slice('Bearer '.length).trim();
  return token || undefined;
}

// version is the account's tokenVersion, which a password reset bumps so every
// token issued before it stops working.
export function mintAccountToken(secret: string, accountId: string, version: number): Promise<string> {
  return new SignJWT({ typ: 'api', ver: version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(accountId)
    .setIssuedAt()
    .setExpirationTime(ACCOUNT_TOKEN_TTL)
    .sign(signingKey(secret));
}

/** No `iat`/`exp`, so the token printed on startup is the same after every restart. */
export function mintLanToken(secret: string): Promise<string> {
  return new SignJWT(LAN_CLAIMS).setProtectedHeader({ alg: 'HS256' }).sign(signingKey(secret));
}

/** What a token says, or null when it was not signed with this secret, has expired or is not an API token. */
export async function readApiToken(secret: string, token: string): Promise<TokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, signingKey(secret), { algorithms: ['HS256'] });
    if (payload.typ !== 'api') {
      return null;
    }
    if (payload.scope === 'all') {
      return { kind: 'lan' };
    }
    if (typeof payload.sub !== 'string' || !payload.sub) {
      return null;
    }
    // A token minted before tokens carried a version counts as version 0.
    const version = payload.ver ?? 0;
    return typeof version === 'number' ? { kind: 'account', accountId: payload.sub, version } : null;
  } catch {
    return null;
  }
}

/** An account as the browser sees it. */
export function accountView(user: AccountRecord): { id: string; username: string; rsns: Array<string> } {
  return { id: user.id, username: user.username, rsns: user.rsns };
}

/** Answers a login with a fresh account token and the account. */
export async function sendSignedIn(secret: string, res: Response, user: AccountRecord, status = 200): Promise<void> {
  const token = await mintAccountToken(secret, user.id, user.tokenVersion);
  res.status(status).json({ token, user: accountView(user) });
}
