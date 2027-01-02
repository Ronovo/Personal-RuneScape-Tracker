import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mintAccountToken, mintLanToken } from './auth.js';
import { openPlayerAccess } from './playerAccess.js';
import { readSettings } from './settings.js';
import { storageKey } from './storageKey.js';
import type { SyncedData, SyncSection } from './sections.js';
import { acceptSync, openSyncStore, parsePayload, readSection } from './sync.js';
import { QUESTION, tempDir } from './testApp.test.js';
import { openAccounts } from './accounts.js';

const SECRET = 'sync-test-secret';
const tmpDir = await tempDir();
const usersTmp = await tempDir();
const store = openSyncStore(tmpDir);
const users = openAccounts(usersTmp);
const lanAccess = openPlayerAccess(
  readSettings({ JWT_SECRET: SECRET, LAN_MODE: '1', USERS_DATA_DIR: usersTmp }), users.records, []);
const lanToken = await mintLanToken(SECRET);

function syncAll(body: unknown, token: string): Promise<SyncedData> {
  return acceptSync(store, lanAccess, token, body);
}

function syncSection(body: unknown, token: string, section: SyncSection): Promise<SyncedData> {
  return acceptSync(store, lanAccess, token, body, [section]);
}

test('storageKey rejects path traversal and invalid usernames', () => {
  for (const bad of ['../evil', '..%2Fevil', 'a/b', 'a\\b', '', 'x'.repeat(30)]) {
    assert.throws(() => storageKey(bad), /Invalid username/);
  }
});

test('storageKey accepts a normal display name', () => {
  assert.equal(storageKey('Zezima 2'), 'zezima 2');
});

test('storageKey folds non-breaking spaces', () => {
  assert.equal(storageKey('Zezima\u00A02'), 'zezima 2');
});

test('parsePayload canonicalizes username to storage key form', () => {
  const result = parsePayload({ username: 'Zezima\u00A02' });
  assert.equal(result.username, 'zezima 2');
});

test('parsePayload rejects missing/invalid fields', () => {
  assert.throws(() => parsePayload({ completedTasks: [] }), /username/i);
  assert.throws(() => parsePayload({ username: 'a', completedTasks: 'nope' }), /completedTasks/i);
  assert.throws(() =>
    parsePayload({
      username: 'a',
      completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }, { taskId: 42 }]
    }),
  { statusCode: 400 });
});

test('parsePayload accepts a payload that omits completedTasks entirely', () => {
  const result = parsePayload({ username: 'a' });
  assert.equal(result.completedTasks, undefined);
});

test('parsePayload filters fake/placeholder quests', () => {
  const result = parsePayload({
    username: 'a',
    completedTasks: [],
    quests: [
      { id: 1, name: "Cook's Assistant", state: 'FINISHED' },
      { id: -1, name: 'Negative id', state: 'NOT_STARTED' },
      { id: 2, name: 'Fake Quest', state: 'NOT_STARTED' }
    ]
  });
  assert.deepEqual(result.quests?.map((q) => q.name), ["Cook's Assistant"]);
});

test('parsePayload rejects a collection log missing groups', () => {
  assert.throws(() =>
    parsePayload({
      username: 'a',
      completedTasks: [],
      collectionLog: { itemsObtained: 0, itemsAvailable: 0 }
    }),
  { statusCode: 400 });
});

test('completedTasks keeps a valid source, allows none, and rejects an invalid one', () => {
  for (const source of ['MANUAL', 'AUTO', undefined]) {
    const parsed = parsePayload({ username: 'a', completedTasks: [{ taskId: 't1', completedAt: '2024-01-01', source }] });
    assert.equal(parsed.completedTasks?.[0]?.source, source);
  }
  assert.throws(() =>
    parsePayload({
      username: 'a',
      completedTasks: [{ taskId: 't1', completedAt: '2024-01-01', source: 'bogus' }]
    }),
  { statusCode: 400 });
});

test('a sync keeps quests/collectionLog when a later sync omits them', async () => {
  const first = await syncAll(
    {
      username: 'merge-test-user',
      completedTasks: [],
      quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }],
      collectionLog: { groups: [] }
    },
    lanToken
  );
  assert.equal(first.quests?.length, 1);
  assert.ok(first.collectionLog);

  const second = await syncAll(
    { username: 'merge-test-user', completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }] }, lanToken
  );
  assert.equal(second.quests?.length, 1);
  assert.ok(second.collectionLog);
  assert.equal(second.completedTasks?.length, 1);
});

test('a sync keeps completedTasks when a later sync omits it', async () => {
  const first = await syncAll(
    {
      username: 'ct-merge-user',
      completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }]
    },
    lanToken
  );
  assert.equal(first.completedTasks?.length, 1);

  const second = await syncAll(
    {
      username: 'ct-merge-user',
      quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }]
    },
    lanToken
  );
  assert.equal(second.completedTasks?.length, 1);
  assert.equal(second.completedTasks?.[0]?.taskId, 't1');
  assert.equal(second.quests?.length, 1);
});

test('a sync keeps completedTasks when a later sync sends an empty array', async () => {
  const first = await syncAll(
    {
      username: 'empty-array-user',
      completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }]
    },
    lanToken
  );
  assert.equal(first.completedTasks?.length, 1);

  const second = await syncAll(
    { username: 'empty-array-user', completedTasks: [] },
    lanToken
  );
  assert.equal(second.completedTasks?.length, 1);
  assert.equal(second.completedTasks?.[0]?.taskId, 't1');
});

test('parsePayload rejects invalid achievement diary and combat achievements', () => {
  assert.throws(() => parsePayload({ username: 'a', achievementDiary: 'nope' }), { statusCode: 400 });
  assert.throws(() =>
    parsePayload({
      username: 'a',
      achievementDiary: [{ area: 'ARDOUGNE', tier: 'INVALID', complete: true }]
    }),
  { statusCode: 400 });
  assert.throws(() => parsePayload({ username: 'a', combatAchievements: { points: 'nope', tasks: [] } }),
    { statusCode: 400 });
});

test('parsePayload accepts achievement diary and combat achievements', () => {
  const result = parsePayload({
    username: 'a',
    achievementDiary: [{ area: 'ARDOUGNE', tier: 'ELITE', complete: true }],
    combatAchievements: {
      points: 100,
      tasks: [{ task: 'ABYSSALSIRE_KILLCOUNT_1', complete: true }]
    }
  });
  assert.equal(result.achievementDiary?.length, 1);
  assert.equal(result.combatAchievements?.points, 100);
  assert.equal(result.combatAchievements?.tasks.length, 1);
});

test('a sync keeps achievementDiary when a later sync sends an empty array', async () => {
  const first = await syncAll(
    {
      username: 'diary-user',
      achievementDiary: [{ area: 'ARDOUGNE', tier: 'ELITE', complete: true }]
    },
    lanToken
  );
  assert.equal(first.achievementDiary?.length, 1);

  const second = await syncAll(
    { username: 'diary-user', achievementDiary: [] }, lanToken
  );
  assert.equal(second.achievementDiary?.length, 1);
});

test('a sync keeps combatAchievements when a later sync omits them', async () => {
  const first = await syncAll(
    {
      username: 'ca-user',
      combatAchievements: {
        points: 50,
        tasks: [{ task: 'ABYSSALSIRE_KILLCOUNT_1', complete: true }]
      }
    },
    lanToken
  );
  assert.equal(first.combatAchievements?.points, 50);

  const second = await syncAll(
    { username: 'ca-user', quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }] },
    lanToken
  );
  assert.equal(second.combatAchievements?.points, 50);
  assert.equal(second.combatAchievements?.tasks.length, 1);
});

test('a sync serializes concurrent writes for the same player', async () => {
  const [first, second] = await Promise.all([
    syncAll(
      {
        username: 'concurrent-user',
        completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }]
      },
      lanToken
    ),
    syncAll(
      {
        username: 'concurrent-user',
        quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }]
      },
      lanToken
    )
  ]);

  assert.ok(first.completedTasks?.length === 1 || second.completedTasks?.length === 1);
  assert.ok(first.quests?.length === 1 || second.quests?.length === 1);

  const finalState = await store.read('concurrent-user');
  assert.equal(finalState?.completedTasks?.length, 1);
  assert.equal(finalState?.quests?.length, 1);
});

test('parsePayload rejects unexpected section keys', () => {
  assert.throws(
    () =>
      parsePayload(
        {
          username: 'a',
          quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }],
          completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }]
        }, ['quests']),
    /Unexpected field: completedTasks/
  );
});

test('parsePayload accepts a quests-only body for the quests section', () => {
  const result = parsePayload(
    {
      username: 'a',
      quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }]
    }, ['quests']);
  assert.equal(result.quests?.length, 1);
  assert.equal(result.completedTasks, undefined);
});

test('a section sync merges only the requested section', async () => {
  await syncSection(
    {
      username: 'section-user',
      completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }]
    },
    lanToken,
    'completedTasks'
  );

  const second = await syncSection(
    {
      username: 'section-user',
      quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }]
    },
    lanToken,
    'quests'
  );

  assert.equal(second.completedTasks?.length, 1);
  assert.equal(second.completedTasks?.[0]?.taskId, 't1');
  assert.equal(second.quests?.length, 1);
});

test('a section sync keeps completedTasks when tasks sync omits them after reinstall', async () => {
  await syncSection(
    {
      username: 'section-empty-user',
      completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }]
    },
    lanToken,
    'completedTasks'
  );

  const second = await syncSection(
    { username: 'section-empty-user', completedTasks: [] }, lanToken,
    'completedTasks'
  );

  assert.equal(second.completedTasks?.length, 1);
  assert.equal(second.completedTasks?.[0]?.taskId, 't1');
});

test('a LAN token sync ignores accountHash and does not require it', async () => {
  const without = await syncAll(
    { username: 'LanUser', completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }] }, lanToken,
  );
  assert.equal(without.username, 'lanuser');
  const withHash = await syncAll(
    { username: 'LanUser2', accountHash: '111', completedTasks: [{ taskId: 't1', completedAt: '2024-01-01' }] },
    lanToken,
  );
  assert.equal(withHash.username, 'lanuser2');
});

test('a sync with a bad token is refused before its body is read', async () => {
  await assert.rejects(() => syncAll(null, 'not-a-token'), { statusCode: 401, message: 'Unauthorized' });
  await assert.rejects(() => syncAll(null, lanToken), { statusCode: 400, message: 'Invalid JSON body' });
});

test('an account token syncs the players it claims, and only with its account hash', async () => {
  const access = openPlayerAccess(readSettings({ JWT_SECRET: SECRET, USERS_DATA_DIR: usersTmp }), users.records, []);
  const user = await users.registerUser('sync-jwt', 'password-123', QUESTION, 'rex');
  const other = await users.registerUser('other-sync-jwt', 'password-123', QUESTION, 'rex');
  const token = await mintAccountToken(SECRET, user.id, user.tokenVersion);
  const otherToken = await mintAccountToken(SECRET, other.id, other.tokenVersion);
  const completedTasks = [{ taskId: 't1', completedAt: '2024-01-01' }];
  const sync = (body: unknown, as: string): Promise<SyncedData> => acceptSync(store, access, as, body);

  await assert.rejects(() => sync({ username: 'MainRsn', completedTasks }, token), /accountHash/);
  await assert.rejects(() => sync({ username: 'MainRsn', accountHash: 42, completedTasks }, token), /accountHash/);
  assert.equal(await store.read('mainrsn'), null);

  const first = await sync({ username: 'MainRsn', accountHash: '123456789012345', completedTasks }, token);
  assert.equal(first.completedTasks?.length, 1);
  assert.equal((await sync({ username: 'AltRsn', accountHash: '123456789012345', completedTasks }, token)).username, 'altrsn');
  assert.equal((await sync({ username: 'Third', accountHash: '999', completedTasks }, token)).username, 'third');

  await assert.rejects(() => sync({ username: 'Stolen', accountHash: '123456789012345', completedTasks }, otherToken), /Jagex account/);
  await assert.rejects(() => sync({ username: 'MainRsn', accountHash: '555', completedTasks }, otherToken),
    /claimed by another account/);
  assert.equal(await store.read('stolen'), null);
});

test('a section reads 404 until it is synced, and a section synced empty reads as empty', async () => {
  const never = { statusCode: 404, message: 'No synced combat achievement data for this player.' };
  await assert.rejects(() => readSection(store, 'combatAchievements', 'Skiller'), never);

  await syncAll({ username: 'Skiller', syncedAt: 'now', quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }] }, lanToken);
  await assert.rejects(() => readSection(store, 'combatAchievements', 'Skiller'), never);

  await syncSection({ username: 'Skiller', syncedAt: 'later', combatAchievements: { points: 0, tasks: [] } }, lanToken,
    'combatAchievements');
  assert.deepEqual(await readSection(store, 'combatAchievements', 'Skiller'), {
    username: 'skiller', syncedAt: 'later', summary: { points: 0, complete: 0, total: 0 }, groups: [], tasks: [],
  });
});

test('a stored section that no longer parses is dropped instead of blocking reads and syncs', async () => {
  await fs.writeFile(path.join(tmpDir, 'stale.json'), JSON.stringify({
    username: 'stale',
    syncedAt: 'then',
    quests: [{ id: 1, name: "Cook's Assistant", state: 'SOME_NEW_STATE' }],
    achievementDiary: [{ area: 'LUMBRIDGE_DRAYNOR', tier: 'EASY', complete: true }],
  }));
  const stored = await store.read('stale');
  assert.equal(stored?.quests, undefined);
  assert.equal(stored?.achievementDiary?.length, 1);
  const merged = await syncSection(
    { username: 'stale', quests: [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }] }, lanToken,
    'quests',
  );
  assert.equal(merged.quests?.length, 1);
});

test('golden sync-payload.json parses as a full snapshot', async () => {
  const body = JSON.parse(readFileSync(new URL('../../src/lib/fixtures/sync-payload.json', import.meta.url), 'utf8'));
  const parsed = parsePayload(body);
  assert.equal(parsed.username, 'testrsn');
  assert.equal(parsed.completedTasks?.length, 1);
  assert.equal(parsed.quests?.length, 1);
  assert.ok(parsed.collectionLog);
  assert.equal(parsed.achievementDiary?.length, 1);
  assert.equal(parsed.combatAchievements?.points, 100);
});
