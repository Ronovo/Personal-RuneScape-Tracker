import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { SignJWT } from 'jose';
import { mintAccountToken, mintLanToken } from './auth.js';
import { openPlayerAccess } from './playerAccess.js';
import type { PlayerAccess } from './playerAccess.js';
import { readSettings } from './settings.js';
import { openSyncStore } from './sync.js';
import { QUESTION, tempDir } from './testApp.test.js';
import { REGISTRATION_WINDOW_SECONDS, openAccounts } from './accounts.js';
import type { AccountRecord } from './accounts.js';
import { loadWatchlist, openWatchlists, saveWatchlist } from './watchlist.js';

const SECRET = 'player-access-test-secret';
const root = await tempDir();
const usersDir = path.join(root, 'users');
let clock = 0;
const users = openAccounts(usersDir, () => clock);
const synced = openSyncStore(path.join(root, 'sync'));
const watchlists = openWatchlists(path.join(root, 'watchlist'));

// Every test starts past the last one's sign-up window.
beforeEach(() => {
  clock += REGISTRATION_WINDOW_SECONDS * 1000 + 1;
});

function accessIn(env: Readonly<Record<string, string>>): PlayerAccess {
  return openPlayerAccess(readSettings({ USERS_DATA_DIR: usersDir, ...env }), users.records, [synced, watchlists]);
}

const access = accessIn({ JWT_SECRET: SECRET });
const lanAccess = accessIn({ JWT_SECRET: SECRET, LAN_MODE: '1' });
const guestAccess = accessIn({});
const lanToken = await mintLanToken(SECRET);

async function register(username: string): Promise<{ user: AccountRecord; token: string }> {
  const user = await users.registerUser(username, 'long-password', QUESTION, 'rex');
  return { user, token: await mintAccountToken(SECRET, user.id, user.tokenVersion) };
}

async function noWrite(): Promise<void> {}

async function syncAs(token: string, rsn: string, accountHash: string | undefined): Promise<void> {
  await access.syncAs(await access.identify(token), rsn, accountHash, noWrite);
}

function rsnsOf(user: AccountRecord): Promise<Array<string> | undefined> {
  return users.records.read(user.id).then((stored) => stored?.rsns);
}

test('an account token speaks for the account it was minted for', async () => {
  const { user, token } = await register('speaker');
  const caller = await access.identify(token);
  assert.equal(caller.kind === 'account' && caller.account.id, user.id);
  assert.equal((await access.account(token)).id, user.id);
});

test('the LAN token is good only in LAN posture, and is never an account', async () => {
  await assert.rejects(() => access.identify(lanToken), { statusCode: 401, message: 'Unauthorized' });
  assert.deepEqual(await lanAccess.identify(lanToken), { kind: 'lan' });
  await assert.rejects(() => lanAccess.account(lanToken), { statusCode: 401 });
});

test('an account token is good only in public posture', async () => {
  const { token } = await register('lanvisitor');
  await assert.rejects(() => lanAccess.identify(token), { statusCode: 401, message: 'Unauthorized' });
});

test('a missing token, a garbage one and a signed token that is not an API token are refused', async () => {
  const session = await new SignJWT({ typ: 'session', sub: 'someone' }).setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(SECRET));
  for (const token of [undefined, '', 'not-a-jwt', 'a.b.c', session, await mintLanToken('another-secret')]) {
    await assert.rejects(() => lanAccess.identify(token), { statusCode: 401, message: 'Unauthorized' }, String(token));
  }
});

test('a token minted before tokens carried a version still works until the password changes', async () => {
  const { user } = await register('unversioned');
  const old = await new SignJWT({ typ: 'api', sub: user.id }).setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(SECRET));
  assert.equal((await access.account(old)).id, user.id);
  await users.resetPassword('unversioned', 'rex', 'new-password');
  await assert.rejects(() => access.account(old), { statusCode: 401 });
});

test('a guest server refuses every token, and asks for none to read', async () => {
  const { token } = await register('guestcaller');
  await assert.rejects(() => guestAccess.identify(token), { statusCode: 401 });
  await assert.rejects(() => guestAccess.account(token), { statusCode: 401 });
  await guestAccess.mayRead(undefined, 'Anyone');
});

test('callers without an account are held to the allowed names, when there are any', async () => {
  const listed = accessIn({ JWT_SECRET: SECRET, LAN_MODE: '1', SYNC_ALLOWED_USERS: 'zezima, other' });
  await listed.mayRead(lanToken, 'Zezima');
  await listed.syncAs({ kind: 'lan' }, 'Other', undefined, noWrite);
  await assert.rejects(() => listed.mayRead(lanToken, 'not-on-list'), { statusCode: 403, message: 'Forbidden' });
  await assert.rejects(() => listed.syncAs({ kind: 'lan' }, 'not-on-list', undefined, noWrite), { statusCode: 403 });
  await assert.rejects(() => accessIn({ SYNC_ALLOWED_USERS: 'zezima' }).mayRead(undefined, 'not-on-list'), { statusCode: 403 });
  await lanAccess.mayRead(lanToken, 'not-on-list');
});

test('a name that will not do as a file name is refused before anything is read', async () => {
  await assert.rejects(() => lanAccess.mayRead(lanToken, '../evil'), { statusCode: 400, message: 'Invalid username' });
  await assert.rejects(() => lanAccess.mayRead(undefined, '../evil'), { statusCode: 401 });
});

test('the first sync claims the RSN and binds the account hash, and later syncs add more of each', async () => {
  const { user, token } = await register('binder');
  await syncAs(token, 'Zezima', '111');
  assert.deepEqual(await rsnsOf(user), ['zezima']);
  await syncAs(token, 'AltOne', '111');
  await syncAs(token, 'Third', '999');
  assert.deepEqual(await rsnsOf(user), ['zezima', 'altone', 'third']);

  const other = await register('otherbind');
  await assert.rejects(() => syncAs(other.token, 'Zezima', '222'), { statusCode: 403, message: /claimed by another account/ });
  await assert.rejects(() => syncAs(other.token, 'NewAlt', '111'), { statusCode: 403, message: /bound to another login/ });
  await assert.rejects(() => syncAs(other.token, 'NewAlt', '999'), { statusCode: 403, message: /bound to another login/ });
  assert.deepEqual(await rsnsOf(other.user), []);
});

test('an account must send its account hash to sync, and the LAN token need not', async () => {
  const { token } = await register('hashless');
  for (const accountHash of [undefined, '', 'abc', '-1', '1'.repeat(20)]) {
    await assert.rejects(() => syncAs(token, 'Hashless', accountHash),
      { statusCode: 400, message: 'Missing or invalid accountHash' }, String(accountHash));
  }
  await syncAs(token, 'Hashless', '-42');
  await lanAccess.syncAs({ kind: 'lan' }, 'LanUser', undefined, noWrite);
});

test('an account reads only the players it has claimed', async () => {
  const { token } = await register('reader');
  await assert.rejects(() => access.mayRead(token, 'Mine'),
    { statusCode: 403, message: 'Forbidden - claim this RSN on your account first' });
  await syncAs(token, 'Mine', '3001');
  await access.mayRead(token, 'MINE');
  const stranger = await register('stranger');
  await assert.rejects(() => access.mayRead(stranger.token, 'Mine'), { statusCode: 403 });
});

// The account file and the claim files are separate writes, so a sync can die with the claims unwritten.
test('the claim file decides access, and a sync writes back one that has gone missing', async () => {
  const { user, token } = await register('healer');
  await syncAs(token, 'Healed', '777');
  await fs.rm(path.join(usersDir, 'rsn-claims', 'healed.json'));
  await fs.rm(path.join(usersDir, 'hash-claims', '777.json'));
  assert.deepEqual(await rsnsOf(user), ['healed']);
  await assert.rejects(() => access.mayRead(token, 'Healed'), { statusCode: 403 });

  await syncAs(token, 'Healed', '777');
  await access.mayRead(token, 'Healed');

  const other = await register('healthief');
  await assert.rejects(() => syncAs(other.token, 'Healed', '888'), /claimed by another account/);
  await assert.rejects(() => syncAs(other.token, 'Elsewhere', '777'), /bound to another login/);
});

test('a bankroll merge and a sync at the same moment keep both changes', async () => {
  const { user, token } = await register('busy');
  await Promise.all([
    users.mergeBankrolls(user.id, { busy: { value: 100, savedAt: 1 } }),
    syncAs(token, 'BusyAlt', '555'),
  ]);
  const saved = await users.records.read(user.id);
  assert.deepEqual(saved?.rsns, ['busyalt']);
  assert.equal(saved?.bankrolls?.busy?.value, 100);
});

test('a sync for an account removed since its token was checked is refused', async () => {
  const { user, token } = await register('vanished');
  const caller = await access.identify(token);
  await users.records.remove(user.id);
  await assert.rejects(() => access.syncAs(caller, 'Vanished', '4001', noWrite), { statusCode: 401 });
  await assert.rejects(() => access.release(user.id, 'Vanished'), { statusCode: 401 });
});

test('a release deletes the player\'s data, frees the name and keeps the binding', async () => {
  const { user, token } = await register('leaver');
  await syncAs(token, 'Left Behind', '6001');
  await syncAs(token, 'Kept', '6001');
  await synced.write('left behind', { username: 'left behind', syncedAt: 'then', quests: [] });
  await saveWatchlist(watchlists, 'Left Behind', [4151]);

  const released = await access.release(user.id, 'LEFT BEHIND');
  assert.deepEqual(released.rsns, ['kept']);
  assert.deepEqual(await rsnsOf(user), ['kept']);
  assert.equal(await synced.read('left behind'), null);
  assert.deepEqual(await loadWatchlist(watchlists, 'left behind'), []);
  await assert.rejects(() => access.mayRead(token, 'Left Behind'), { statusCode: 403 });

  const next = await register('nextholder');
  await assert.rejects(() => syncAs(next.token, 'Left Behind', '6001'), /bound to another login/);
  await syncAs(next.token, 'Left Behind', '6002');
  await access.mayRead(next.token, 'Left Behind');
});

test('only the account that holds a name can release it', async () => {
  const holder = await register('holder');
  const other = await register('grabber');
  await syncAs(holder.token, 'Held', '7001');
  await saveWatchlist(watchlists, 'Held', [1]);
  for (const rsn of ['Held', 'Never Claimed']) {
    await assert.rejects(() => access.release(other.user.id, rsn),
      { statusCode: 403, message: 'Forbidden - claim this RSN on your account first' });
  }
  assert.deepEqual(await loadWatchlist(watchlists, 'Held'), [1]);
  await assert.rejects(() => access.release(holder.user.id, '../evil'), { statusCode: 400 });
});

test('a release that died after removing the claim can be finished', async () => {
  const { user, token } = await register('halfgone');
  await syncAs(token, 'Half Gone', '8001');
  await fs.rm(path.join(usersDir, 'rsn-claims', 'half gone.json'));
  assert.deepEqual((await access.release(user.id, 'Half Gone')).rsns, []);
});

test('two accounts that sync one unclaimed RSN at the same moment do not both get it', async () => {
  const one = await register('racer-one');
  const two = await register('racer-two');
  const results = await Promise.allSettled([syncAs(one.token, 'Contested', '9101'), syncAs(two.token, 'Contested', '9102')]);
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  const [winner, loser] = results[0]?.status === 'fulfilled' ? [one, two] : [two, one];
  assert.deepEqual(await rsnsOf(winner.user), ['contested']);
  assert.deepEqual(await rsnsOf(loser.user), []);
  await access.mayRead(winner.token, 'Contested');
  await assert.rejects(() => access.mayRead(loser.token, 'Contested'), { statusCode: 403 });
});

test('two accounts that sync with one account hash at the same moment do not both bind it', async () => {
  const one = await register('binder-one');
  const two = await register('binder-two');
  const results = await Promise.allSettled([syncAs(one.token, 'Bound One', '9103'), syncAs(two.token, 'Bound Two', '9103')]);
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  const [winner, loser] = results[0]?.status === 'fulfilled' ? [one, two] : [two, one];
  assert.equal((await rsnsOf(winner.user))?.length, 1);
  assert.deepEqual(await rsnsOf(loser.user), []);
});

test('a release waits for a sync of that player that is under way, so nothing is written back after it', async () => {
  const { user, token } = await register('overlap');
  await syncAs(token, 'Overlap', '9201');
  const order: Array<string> = [];
  let started = (): void => {};
  const writing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const syncing = access.syncAs(await access.identify(token), 'Overlap', '9201', async () => {
    started();
    await wait(50);
    order.push('written');
  });
  await writing;
  const releasing = access.release(user.id, 'Overlap').then(() => order.push('released'));
  await Promise.all([syncing, releasing]);
  assert.deepEqual(order, ['written', 'released']);
});
