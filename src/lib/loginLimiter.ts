import { httpError } from './errors.js';

export const MAX_FAILURES = 5;
export const LOCK_SECONDS = 60;
export const LOCKED_OUT = 'Too many wrong passwords. Wait a minute and try again.';

export interface LoginLimiter {
  /** Runs check, the password check, and resolves to what it found. Refuses with a 429 while the key is locked. */
  attempt: (key: string, check: () => Promise<boolean>) => Promise<boolean>;
}

/**
 * Locks a key, the one an account is found by, out for a while after too many wrong passwords in a row. The rule
 * and its numbers are ronovo_portfolio_auth's. Counts are kept in memory, so each server process limits on its
 * own. A key's count is forgotten LOCK_SECONDS after its last wrong password, or when its lock ends. `now` is a
 * clock in milliseconds.
 */
export function loginLimiter(now: () => number): LoginLimiter {
  const failures = new Map<string, { count: number; until: number }>();

  async function attempt(key: string, check: () => Promise<boolean>): Promise<boolean> {
    const at = now();
    for (const [name, entry] of failures) {
      if (entry.until <= at) {
        failures.delete(name);
      }
    }
    const count = failures.get(key)?.count ?? 0;
    if (count >= MAX_FAILURES) {
      throw httpError(LOCKED_OUT, 429);
    }
    // Counted before the check runs, so tries sent at the same moment cannot all slip in under the limit.
    failures.set(key, { count: count + 1, until: at + LOCK_SECONDS * 1000 });

    const valid = await check();
    const counted = failures.get(key);
    if (valid) {
      failures.delete(key);
    } else if (counted && counted.count >= MAX_FAILURES) {
      failures.set(key, { count: MAX_FAILURES, until: now() + LOCK_SECONDS * 1000 });
    }
    return valid;
  }

  return { attempt };
}
