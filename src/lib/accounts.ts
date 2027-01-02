import { createHash, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { openClaims } from './claims.js';
import { httpError } from './errors.js';
import { jsonFields, openStore } from './jsonStore.js';
import type { JsonStore } from './jsonStore.js';
import { loginLimiter } from './loginLimiter.js';
import {
  MAX_USERNAME_LENGTH, PASSWORD_RULE, USERNAME_RULE, passwordAccepted, usernameAccepted,
} from '../shared/accountRules.js';
import { UNAUTHORIZED } from '../shared/api.js';
import { MAX_SECURITY_ANSWER, answerProblem, normalizeAnswer } from '../shared/securityQuestions.js';

// promisify() picks the no-options overload, which drops the cost parameters
// this module passes.
const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options?: ScryptOptions,
) => Promise<Buffer>;

export interface AccountRecord {
  id: string;
  username: string;
  passwordHash: string;
  securityQuestion?: string;
  securityAnswerHash?: string;
  resetFailures: number;
  resetLockedUntil: number;
  // Bumped by a password reset. API tokens carry the version they were issued under.
  tokenVersion: number;
  /** The RSNs this account has claimed, for showing. The claim files decide access. */
  rsns: Array<string>;
  portfolioSub?: string;
  bankrolls?: Record<string, SavedBankroll>;
  createdAt: string;
}

export interface SavedBankroll {
  value: number;
  savedAt: number;
}

export interface Accounts {
  records: JsonStore<AccountRecord>;
  registerUser: (username: string, password: string, question: string, answer: string) => Promise<AccountRecord>;
  loginUser: (username: string, password: string) => Promise<AccountRecord>;
  securityQuestionFor: (username: string) => Promise<string>;
  resetPassword: (username: string, answer: string, password: string) => Promise<void>;
  getUserByPortfolioSub: (sub: string) => Promise<AccountRecord | null>;
  linkPortfolio: (userId: string, sub: string) => Promise<AccountRecord>;
  portfolioUser: (sub: string, portfolioName: string) => Promise<AccountRecord>;
  mergeBankrolls: (userId: string, incoming: Record<string, SavedBankroll>) => Promise<Record<string, SavedBankroll>>;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function amount(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/** The entries that are amounts. No prototype, so a bucket named __proto__ or toString is just a key. */
export function parseBankrolls(raw: unknown): Record<string, SavedBankroll> {
  const bankrolls: Record<string, SavedBankroll> = Object.create(null);
  for (const [bucket, entry] of Object.entries(jsonFields(raw) ?? {})) {
    const fields = jsonFields(entry);
    const value = fields?.value;
    const savedAt = fields?.savedAt;
    if (bucket.length <= 64 && typeof value === 'number' && Number.isFinite(value) && value >= 0
      && typeof savedAt === 'number' && Number.isFinite(savedAt)) {
      bankrolls[bucket] = { value, savedAt };
    }
  }
  return bankrolls;
}

function parseUser(raw: unknown): AccountRecord {
  const fields = jsonFields(raw);
  if (!fields || typeof fields.id !== 'string' || typeof fields.username !== 'string'
    || typeof fields.passwordHash !== 'string') {
    throw new Error('Unreadable account file');
  }
  return {
    id: fields.id,
    username: fields.username,
    passwordHash: fields.passwordHash,
    securityQuestion: text(fields.securityQuestion),
    securityAnswerHash: text(fields.securityAnswerHash),
    resetFailures: amount(fields.resetFailures) ?? 0,
    resetLockedUntil: amount(fields.resetLockedUntil) ?? 0,
    tokenVersion: amount(fields.tokenVersion) ?? 0,
    rsns: Array.isArray(fields.rsns) ? fields.rsns.flatMap((rsn) => text(rsn) ?? []) : [],
    portfolioSub: text(fields.portfolioSub),
    bankrolls: fields.bankrolls === undefined ? undefined : parseBankrolls(fields.bankrolls),
    createdAt: text(fields.createdAt) ?? '',
  };
}

// A username is hashed rather than used as a file name, so nothing a user types can act as a path segment.
function usernameKey(username: string): string {
  return createHash('sha256').update(username.trim().toLowerCase()).digest('hex');
}

// The cost ronovo_portfolio_auth hashes at. It is written into each hash rather than assumed, so a hash made at
// another cost still verifies.
const SCRYPT_KEY_LEN = 64;
const SCRYPT_PARAMS = { N: 32_768, r: 8, p: 1 } as const;
// Node allows scrypt 32 MiB unless told otherwise, which this cost does not fit in.
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

interface StoredHash {
  params: { N: number; r: number; p: number };
  salt: string;
  hashB64: string;
}

function parseStoredHash(stored: string): StoredHash | null {
  const parts = stored.split(':');
  // A salt is a UUID, so no part can contain a colon of its own.
  if (parts[0] !== 'scrypt' || parts.length !== 6) {
    return null;
  }
  const [, n, r, p, salt, hashB64] = parts;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (!salt || !hashB64 || !Object.values(params).every(Number.isInteger)) {
    return null;
  }
  return { params, salt, hashB64 };
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomUUID();
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_LEN, { ...SCRYPT_PARAMS, maxmem: SCRYPT_MAXMEM });
  const { N, r, p } = SCRYPT_PARAMS;
  return `scrypt:${N}:${r}:${p}:${salt}:${derived.toString('base64')}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStoredHash(stored);
  if (!parsed) {
    return false;
  }
  const derived = await scryptAsync(password, parsed.salt, SCRYPT_KEY_LEN, { ...parsed.params, maxmem: SCRYPT_MAXMEM });
  const expected = Buffer.from(parsed.hashB64, 'base64');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function checkPassword(password: string): void {
  if (!passwordAccepted(password)) {
    throw httpError(PASSWORD_RULE, 400);
  }
}

const ANSWER_PROBLEMS = {
  question: 'Pick a security question',
  empty: 'Answer your security question',
  long: `Keep the security answer to ${MAX_SECURITY_ANSWER} characters or fewer`,
};

function checkSecurityAnswer(question: string, answer: string): void {
  const problem = answerProblem(question, answer);
  if (problem) {
    throw httpError(ANSWER_PROBLEMS[problem], 400);
  }
}

export const MAX_RESET_FAILURES = 5;
export const RESET_LOCK_MS = 15 * 60 * 1000;

export const MAX_REGISTRATIONS = 20;
export const REGISTRATION_WINDOW_SECONDS = 600;
export const TOO_MANY_REGISTRATIONS = 'Too many new accounts right now. Try again in a few minutes.';

// The portfolio's account id. Checked before it becomes a file name.
const PORTFOLIO_SUB_RE = /^[A-Za-z0-9_-]{1,64}$/;

function checkPortfolioSub(sub: string): void {
  if (!PORTFOLIO_SUB_RE.test(sub)) {
    throw httpError('Invalid portfolio account', 400);
  }
}

/** The account, or a 401 when it has gone since the caller's token was checked. */
export function present(user: AccountRecord | null): AccountRecord {
  if (!user) {
    throw httpError(UNAUTHORIZED, 401);
  }
  return user;
}

/**
 * The accounts kept in dir, with the indexes that find one by username or by portfolio account. `now` is the
 * clock, in milliseconds, that the login lock and the sign-up cap run on.
 */
export function openAccounts(dir: string, now: () => number = () => performance.now()): Accounts {
  const records = openStore(dir, parseUser);
  const usernames = openClaims(path.join(dir, 'by-username'));
  const portfolioSubs = openClaims(path.join(dir, 'portfolio-claims'));
  const logins = loginLimiter(now);
  let registrations: Array<number> = [];

  // Sign-ups are capped across the whole server, in memory. Accounts made by a portfolio login do not count.
  function takeRegistrationSlot(): number {
    const at = now();
    registrations = registrations.filter((taken) => taken > at - REGISTRATION_WINDOW_SECONDS * 1000);
    if (registrations.length >= MAX_REGISTRATIONS) {
      throw httpError(TOO_MANY_REGISTRATIONS, 429);
    }
    registrations.push(at);
    return at;
  }

  async function getUserByUsername(username: string): Promise<AccountRecord | null> {
    const claim = await usernames.read(usernameKey(username));
    return claim ? records.read(claim.userId) : null;
  }

  // Writes a new account under a username that is free. Index first, record
  // second: the index is the uniqueness claim, so a half-finished registration
  // fails closed - the name is held by an id that resolves to nothing, which logs
  // in as "invalid username or password" and is re-claimable by the next attempt.
  // The other order would leave an orphan account with its name still free.
  function createUser(
    fields: Pick<AccountRecord, 'id' | 'username' | 'passwordHash'>
      & Partial<Pick<AccountRecord, 'securityQuestion' | 'securityAnswerHash' | 'portfolioSub'>>,
  ): Promise<AccountRecord | null> {
    const key = usernameKey(fields.username);
    return usernames.update(key, async (claim) => {
      if (claim && await records.read(claim.userId)) {
        return null;
      }
      const user: AccountRecord = {
        rsns: [], createdAt: new Date().toISOString(), resetFailures: 0, resetLockedUntil: 0, tokenVersion: 0, ...fields,
      };
      await usernames.write(key, { userId: user.id });
      await records.write(user.id, user);
      return user;
    });
  }

  async function registerUser(username: string, password: string, question: string, answer: string): Promise<AccountRecord> {
    if (!usernameAccepted(username)) {
      throw httpError(USERNAME_RULE, 400);
    }
    checkPassword(password);
    checkSecurityAnswer(question, answer);
    const slot = takeRegistrationSlot();
    const user = await createUser({
      id: randomUUID(),
      username,
      passwordHash: await hashPassword(password),
      securityQuestion: question,
      securityAnswerHash: await hashPassword(normalizeAnswer(answer)),
    });
    if (!user) {
      // A name that was taken made no account, so it gives its place back.
      registrations.splice(registrations.indexOf(slot), 1);
      throw httpError('That username is taken', 409);
    }
    return user;
  }

  async function loginUser(username: string, password: string): Promise<AccountRecord> {
    const user = await getUserByUsername(username);
    // Locked under the key the account is found by, so no other spelling of the name gets tries of its own.
    const valid = await logins.attempt(
      usernameKey(username), async () => user !== null && await verifyPassword(password, user.passwordHash));
    if (!user || !valid) {
      throw httpError('Invalid username or password', 401);
    }
    return user;
  }

  // Usernames are public (registering says when one is taken), so the reset steps say plainly when there is no
  // such account.
  async function resetUser(username: string): Promise<{ id: string; securityQuestion: string; securityAnswerHash: string }> {
    const user = await getUserByUsername(username);
    if (!user) {
      throw httpError('There is no account with that username', 404);
    }
    const { id, securityQuestion, securityAnswerHash } = user;
    if (!securityQuestion || !securityAnswerHash) {
      throw httpError('That account logs in with the portfolio and has no security question', 400);
    }
    return { id, securityQuestion, securityAnswerHash };
  }

  async function securityQuestionFor(username: string): Promise<string> {
    return (await resetUser(username)).securityQuestion;
  }

  /**
   * Sets a new password when the security answer is right, and stops every API
   * token issued before it. Too many wrong answers lock resets for a while.
   */
  async function resetPassword(username: string, answer: string, password: string): Promise<void> {
    checkPassword(password);
    const { id, securityAnswerHash } = await resetUser(username);
    await records.update(id, async (stored) => {
      const user = present(stored);
      if (Date.now() < user.resetLockedUntil) {
        throw httpError(`Too many wrong answers. Try again in ${RESET_LOCK_MS / 60_000} minutes.`, 429);
      }
      if (!(await verifyPassword(normalizeAnswer(answer), securityAnswerHash))) {
        const failures = user.resetFailures + 1;
        const locked = failures >= MAX_RESET_FAILURES;
        await records.write(id, {
          ...user, resetFailures: locked ? 0 : failures, resetLockedUntil: locked ? Date.now() + RESET_LOCK_MS : 0,
        });
        throw httpError('That answer is wrong', 400);
      }
      await records.write(id, {
        ...user,
        passwordHash: await hashPassword(password),
        resetFailures: 0,
        resetLockedUntil: 0,
        tokenVersion: user.tokenVersion + 1,
      });
    });
  }

  async function getUserByPortfolioSub(sub: string): Promise<AccountRecord | null> {
    if (!PORTFOLIO_SUB_RE.test(sub)) return null;
    const claim = await portfolioSubs.read(sub);
    const user = claim ? await records.read(claim.userId) : null;
    return user?.portfolioSub === sub ? user : null;
  }

  /** Links an account the player already has to their portfolio account. */
  async function linkPortfolio(userId: string, sub: string): Promise<AccountRecord> {
    checkPortfolioSub(sub);
    return portfolioSubs.update(sub, () => records.update(userId, async (stored) => {
      const user = present(stored);
      if (user.portfolioSub) {
        throw httpError('That account is already linked to another portfolio account', 409);
      }
      if (await getUserByPortfolioSub(sub)) {
        throw httpError('Your portfolio account is already linked to another tracker account', 409);
      }
      // Index first, record second, as createUser does: a link that dies in between can be asked for again.
      const linked = { ...user, portfolioSub: sub };
      await portfolioSubs.write(sub, { userId: user.id });
      await records.write(user.id, linked);
      return linked;
    }));
  }

  /**
   * A new account linked to a portfolio account and named after it. Its
   * password is random and never shown, so logging in with the portfolio
   * account is the only way in.
   */
  async function portfolioUser(sub: string, portfolioName: string): Promise<AccountRecord> {
    checkPortfolioSub(sub);
    return portfolioSubs.update(sub, async () => {
      const existing = await getUserByPortfolioSub(sub);
      if (existing) {
        return existing;
      }
      const base = usernameAccepted(portfolioName) ? portfolioName : 'player';
      const id = randomUUID();
      const passwordHash = await hashPassword(randomUUID());
      await portfolioSubs.write(sub, { userId: id });
      for (let n = 1; ; n++) {
        const username = n === 1 ? base : `${base.slice(0, MAX_USERNAME_LENGTH - String(n).length)}${n}`;
        const user = await createUser({ id, username, passwordHash, portfolioSub: sub });
        if (user) {
          return user;
        }
      }
    /* c8 ignore next - the loop only ends by returning the new account */
    });
  }

  /** Merges a browser's Flip bankrolls into the account's, keeping the newer value per player. */
  function mergeBankrolls(
    userId: string,
    incoming: Record<string, SavedBankroll>,
  ): Promise<Record<string, SavedBankroll>> {
    return records.update(userId, async (stored) => {
      const user = present(stored);
      const merged: Record<string, SavedBankroll> = Object.assign(Object.create(null), user.bankrolls);
      let changed = false;
      for (const [bucket, entry] of Object.entries(incoming)) {
        if (!merged[bucket] || entry.savedAt > merged[bucket].savedAt) {
          merged[bucket] = entry;
          changed = true;
        }
      }
      if (changed) {
        await records.write(userId, { ...user, bankrolls: merged });
      }
      return merged;
    });
  }

  return {
    records, registerUser, loginUser, securityQuestionFor, resetPassword, getUserByPortfolioSub, linkPortfolio,
    portfolioUser, mergeBankrolls,
  };
}
