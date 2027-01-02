/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './pageHarness.test.js';
import { ApiError, fetchJson, UNAUTHORIZED_HINT } from './http.js';

test('an answer comes back as its data', async () => {
  loadPage('index.html', { routes: { 'GET /api/watchlist/zezima': { body: { itemIds: [4151] } } } });
  assert.deepEqual(await fetchJson('/api/watchlist/zezima'), { itemIds: [4151] });
});

test('a failed answer throws the reason the server gave, with its status', async () => {
  loadPage('index.html', {
    routes: { 'GET /api/quests/zezima': { status: 404, body: { error: 'No synced quest data for this player.' } } },
  });
  await assert.rejects(fetchJson('/api/quests/zezima'), (error) => {
    assert.ok(error instanceof ApiError);
    assert.deepEqual([error.message, error.status], ['No synced quest data for this player.', 404]);
    return true;
  });
});

test('a failed answer with no reason gets the caller\'s words, or a general line', async () => {
  loadPage('index.html', { routes: { 'GET /api/ge/flips': { status: 502, body: {} } } });
  await assert.rejects(fetchJson('/api/ge/flips', undefined, 'Scan failed'), { message: 'Scan failed', status: 502 });
  await assert.rejects(fetchJson('/api/ge/flips'), { message: 'Request failed', status: 502 });
});

test('a 401 with its own reason keeps it; a bare one gets the sign-in hint', async () => {
  const page = loadPage('index.html', {
    routes: { 'POST /api/auth/login': { status: 401, body: { error: 'Invalid username or password' } } },
  });
  await assert.rejects(fetchJson('/api/auth/login', { method: 'POST' }), { message: 'Invalid username or password', status: 401 });
  for (const body of [{ error: 'Unauthorized' }, {}]) {
    page.routes['GET /api/watchlist/x'] = { status: 401, body };
    await assert.rejects(fetchJson('/api/watchlist/x'), { message: UNAUTHORIZED_HINT, status: 401 });
  }
});

test('a reply with no content type is not read as JSON', async () => {
  loadPage('index.html');
  globalThis.fetch = async () => new Response(null, { status: 204 });
  await assert.rejects(fetchJson('/api/anything'), /Server returned HTML instead of JSON/);
});
