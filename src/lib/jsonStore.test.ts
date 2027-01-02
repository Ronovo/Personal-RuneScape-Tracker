import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { jsonFields, loadJsonAsset, openStore } from './jsonStore.js';
import { tempDir } from './testApp.test.js';

interface Counter {
  n: number;
}

function parseCounter(raw: unknown): Counter {
  const n = jsonFields(raw)?.n;
  if (typeof n !== 'number') {
    throw new Error('not a counter');
  }
  return { n };
}

const tmp = await tempDir();
const store = openStore(tmp, parseCounter);

test('a key that was never written reads as null', async () => {
  assert.equal(await store.read('nope'), null);
});

test('a file that is not JSON, or not the stored shape, is an error rather than looking empty', async () => {
  await fs.writeFile(path.join(tmp, 'corrupt.json'), '{not json', 'utf8');
  await assert.rejects(() => store.read('corrupt'), SyntaxError);
  await fs.writeFile(path.join(tmp, 'odd.json'), '{"n":"one"}', 'utf8');
  await assert.rejects(() => store.read('odd'), /not a counter/);
});

test('a value written is read back, in a folder made on the first write', async () => {
  const nested = openStore(path.join(tmp, 'nested', 'deep'), parseCounter);
  await nested.write('value', { n: 3 });
  assert.deepEqual(await nested.read('value'), { n: 3 });
});

test('parse is told the key the file was stored under', async () => {
  const keys = openStore(tmp, (_raw, key) => key);
  await store.write('named', { n: 1 });
  assert.equal(await keys.read('named'), 'named');
});

test('writes to one key at the same moment land in order and leave no temp files', async () => {
  const dir = path.join(tmp, 'race');
  const racing = openStore(dir, parseCounter);
  await Promise.all(Array.from({ length: 20 }, (_, n) => racing.write('race', { n })));
  assert.deepEqual(await racing.read('race'), { n: 19 });
  assert.deepEqual(await fs.readdir(dir), ['race.json']);
});

test('writes to different keys all land', async () => {
  await Promise.all(Array.from({ length: 5 }, (_, n) => store.write(`parallel-${n}`, { n })));
  for (let n = 0; n < 5; n++) {
    assert.deepEqual(await store.read(`parallel-${n}`), { n });
  }
});

test('a write that cannot land leaves no temp file behind and reports the failure', async () => {
  const dir = path.join(tmp, 'blocked');
  await fs.mkdir(path.join(dir, 'occupied.json'), { recursive: true });
  await fs.writeFile(path.join(dir, 'occupied.json', 'keep.txt'), 'x');
  await assert.rejects(() => openStore(dir, parseCounter).write('occupied', { n: 1 }));
  assert.deepEqual((await fs.readdir(dir)).filter((name) => name.endsWith('.tmp')), []);
});

test('updates of one key take turns, so none works from a stale value', async () => {
  await store.write('counted', { n: 0 });
  await Promise.all(Array.from({ length: 10 }, () => store.update('counted', async (current) => {
    await store.write('counted', { n: (current?.n ?? 0) + 1 });
  })));
  assert.deepEqual(await store.read('counted'), { n: 10 });
});

test('an update that fails does not hold up the next one, and hands back what change returns', async () => {
  const failed = store.update('failing', async () => {
    throw new Error('no');
  });
  const next = store.update('failing', async () => 'kept');
  await assert.rejects(failed, /no/);
  assert.equal(await next, 'kept');
});

test('a removed key reads as never written, and removing it again is not an error', async () => {
  await store.write('gone', { n: 1 });
  await store.remove('gone');
  assert.equal(await store.read('gone'), null);
  await store.remove('gone');
});

test('jsonFields gives the fields of an object and null for anything else', () => {
  assert.deepEqual(jsonFields({ a: 1 }), { a: 1 });
  for (const other of [null, undefined, 'text', 7, [1, 2]]) {
    assert.equal(jsonFields(other), null);
  }
});

test('loadJsonAsset reads an asset relative to the calling module', () => {
  const meta = loadJsonAsset<{ tasks: unknown[] }>(import.meta.url, 'leagues-task-metadata.json');
  assert.ok(Array.isArray(meta.tasks) && meta.tasks.length > 0);
});
