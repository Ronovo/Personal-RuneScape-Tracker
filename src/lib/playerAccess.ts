import path from 'node:path';
import { readApiToken } from './auth.js';
import { openClaims } from './claims.js';
import { httpError } from './errors.js';
import type { JsonStore } from './jsonStore.js';
import type { Settings } from './settings.js';
import { storageKey } from './storageKey.js';
import { present } from './accounts.js';
import type { AccountRecord } from './accounts.js';
import { UNAUTHORIZED } from '../shared/api.js';

const ACCOUNT_HASH_RE = /^-?[0-9]{1,19}$/;
const NOT_CLAIMED = 'Forbidden - claim this RSN on your account first';

/** Who an API token speaks for. */
export type Caller =
  | { kind: 'lan' }
  | { kind: 'account'; account: AccountRecord };

/** Somewhere a player's data is kept under their folded RSN. */
interface PlayerData {
  remove(rsn: string): Promise<void>;
}

/**
 * Who may read and sync which player. An account's claim on an RSN and its binding to an account hash are each
 * one file naming the account, and those files decide. The list of RSNs on the account is only for showing.
 */
export interface PlayerAccess {
  /** 401 unless the token is good in this posture. */
  identify: (token: string | undefined) => Promise<Caller>;
  /** The account an account token belongs to. 401 for anything else. */
  account: (token: string | undefined) => Promise<AccountRecord>;
  /** Refuses unless the token may read this player. A guest server asks for no token. */
  mayRead: (token: string | undefined, rsn: string) => Promise<void>;
  /**
   * Runs write if the caller may sync as this player, and refuses otherwise. An account's first sync as a player
   * claims the RSN, and its first sync with an account hash binds it. A release of the RSN waits until write is done.
   */
  syncAs: <R>(caller: Caller, rsn: string, accountHash: string | undefined, write: () => Promise<R>) => Promise<R>;
  /** Gives up the account's claim on an RSN and deletes that player's data. The binding stays. */
  release: (accountId: string, rsn: string) => Promise<AccountRecord>;
}

function checkAccountHash(value: string | undefined): string {
  if (value === undefined || !ACCOUNT_HASH_RE.test(value) || value === '-1') {
    throw httpError('Missing or invalid accountHash', 400);
  }
  return value;
}

export function openPlayerAccess(
  settings: Settings,
  accounts: JsonStore<AccountRecord>,
  playerData: ReadonlyArray<PlayerData>,
): PlayerAccess {
  const claims = openClaims(path.join(settings.usersDir, 'rsn-claims'));
  const bindings = openClaims(path.join(settings.usersDir, 'hash-claims'));

  async function identify(token: string | undefined): Promise<Caller> {
    if (settings.posture === 'guest') {
      throw httpError(UNAUTHORIZED, 401);
    }
    const said = token ? await readApiToken(settings.jwtSecret, token) : null;
    if (said?.kind === 'lan' && settings.posture === 'lan') {
      return { kind: 'lan' };
    }
    if (said?.kind === 'account' && settings.posture === 'public') {
      const account = await accounts.read(said.accountId);
      if (account && said.version === account.tokenVersion) {
        return { kind: 'account', account };
      }
    }
    throw httpError(UNAUTHORIZED, 401);
  }

  async function account(token: string | undefined): Promise<AccountRecord> {
    const caller = await identify(token);
    if (caller.kind !== 'account') {
      throw httpError(UNAUTHORIZED, 401);
    }
    return caller.account;
  }

  // Applies to every caller without an account: the LAN token, and anyone at all on a guest server.
  function checkAllowed(rsn: string): void {
    if (settings.syncAllowedRsns.size > 0 && !settings.syncAllowedRsns.has(rsn)) {
      throw httpError('Forbidden', 403);
    }
  }

  async function mayRead(token: string | undefined, name: string): Promise<void> {
    const caller = settings.posture === 'guest' ? null : await identify(token);
    const rsn = storageKey(name);
    if (caller?.kind !== 'account') {
      checkAllowed(rsn);
      return;
    }
    if ((await claims.read(rsn))?.userId !== caller.account.id) {
      throw httpError(NOT_CLAIMED, 403);
    }
  }

  async function syncAs<R>(
    caller: Caller, name: string, accountHash: string | undefined, write: () => Promise<R>,
  ): Promise<R> {
    const rsn = storageKey(name);
    if (caller.kind !== 'account') {
      checkAllowed(rsn);
      return write();
    }
    const hash = checkAccountHash(accountHash);
    const accountId = caller.account.id;

    // Every sync and release takes its turns in one order: the account, then the RSN, then the account hash.
    return accounts.update(accountId, (stored) => claims.update(rsn, async (claim) => {
      const account = present(stored);
      if (claim && claim.userId !== accountId) {
        throw httpError('Forbidden - that RSN is claimed by another account', 403);
      }
      // The files that decide come first and the list second, so a sync that dies in between still holds the
      // name, and the next sync finishes the job.
      await bindings.update(hash, async (binding) => {
        if (binding && binding.userId !== accountId) {
          throw httpError('Forbidden - that Jagex account is bound to another login', 403);
        }
        if (!binding) {
          await bindings.write(hash, { userId: accountId });
        }
      });
      if (!claim) {
        await claims.write(rsn, { userId: accountId });
      }
      if (!account.rsns.includes(rsn)) {
        await accounts.write(accountId, { ...account, rsns: [...account.rsns, rsn] });
      }
      return write();
    }));
  }

  async function release(accountId: string, name: string): Promise<AccountRecord> {
    const rsn = storageKey(name);
    return accounts.update(accountId, (stored) => claims.update(rsn, async (claim) => {
      const account = present(stored);
      const listed = account.rsns.includes(rsn);
      // A release that died after removing the claim left the name on the list, and may be finished.
      if (claim?.userId !== accountId && !(claim === null && listed)) {
        throw httpError(NOT_CLAIMED, 403);
      }

      // The data goes while the claim still keeps everyone else out, so the next account to claim the name
      // starts with nothing.
      for (const data of playerData) {
        await data.remove(rsn);
      }
      await claims.remove(rsn);
      if (!listed) {
        return account;
      }
      const released = { ...account, rsns: account.rsns.filter((held) => held !== rsn) };
      await accounts.write(accountId, released);
      return released;
    }));
  }

  return { identify, account, mayRead, syncAs, release };
}
