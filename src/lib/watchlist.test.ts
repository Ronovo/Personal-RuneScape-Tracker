import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tempDir } from './testApp.test.js';
import { loadWatchlist, openWatchlists, saveWatchlist } from './watchlist.js';

const tmp = await tempDir();
const watchlists = openWatchlists(tmp);

test('a player with no watchlist reads as empty, not as an error', async () => {
  assert.deepEqual(await loadWatchlist(watchlists, 'nobody'), []);
});

test('saveWatchlist de-dupes, drops non-integers, and preserves order', async () => {
  const saved = await saveWatchlist(watchlists, 'Zezima', [4151, 4151, 'x', 1.5, null, 561, undefined, NaN]);
  assert.deepEqual(saved, [4151, 561]);
  assert.deepEqual(await loadWatchlist(watchlists, 'zezima'), [4151, 561]);
});

test('the watchlist is keyed by the normalised name, like every other player file', async () => {
  await saveWatchlist(watchlists, 'Some Player', [1]);
  assert.deepEqual(await loadWatchlist(watchlists, 'SOME PLAYER'), [1]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(tmp, 'some player.json'), 'utf8')), { itemIds: [1] });
});

test('a non-array body and an over-long list are both rejected', async () => {
  await assert.rejects(() => saveWatchlist(watchlists, 'zezima', { itemIds: [1] }), /Invalid watchlist/);
  const tooMany = Array.from({ length: 201 }, (_, i) => i);
  await assert.rejects(() => saveWatchlist(watchlists, 'zezima', tooMany), /cannot exceed 200 items/);
});
