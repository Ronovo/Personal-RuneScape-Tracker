/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, type Route } from './pageHarness.test.js';

// session.ts keeps the posture it read for the life of the module, so each case gets its own copy.
let copies = 0;
async function freshSession(): Promise<typeof import('./session.js')> {
  return (await import(`./session.js?copy=${++copies}`)) as typeof import('./session.js');
}

const PUBLIC = { 'GET /api/auth/status': { body: { mode: 'public', accounts: true } } };
const ACCOUNT = { id: 'u1', username: 'pilot', rsns: ['lynx titan'] };

test('a posture the server cannot give reads as guest', async () => {
  const failures: Route[] = [{ status: 500, body: {} }, { html: '<p>proxy</p>' }, () => { throw new Error('offline'); }];
  for (const route of failures) {
    loadPage('index.html', { routes: { 'GET /api/auth/status': route } });
    const session = await freshSession();
    assert.deepEqual(await session.loadPosture(), { mode: 'guest' });
  }
});

test('a posture that could not be read is asked for again, and callers waiting together share one read', async () => {
  const page = loadPage('index.html', { routes: { 'GET /api/auth/status': { status: 500, body: {} } } });
  const session = await freshSession();
  assert.deepEqual(await session.loadPosture(), { mode: 'guest' });

  page.routes['GET /api/auth/status'] = { body: { mode: 'public', accounts: true, portfolio: true, portfolioUrl: 'http://portfolio.test' } };
  const read = { mode: 'public', portfolioUrl: 'http://portfolio.test' };
  assert.deepEqual(await Promise.all([session.loadPosture(), session.loadPosture()]), [read, read]);
  assert.deepEqual(await session.loadPosture(), read);
  assert.equal(page.requests.filter((r) => r.url === '/api/auth/status').length, 2);
});

test('a posture answer the page cannot use reads as guest, and a portfolio address that is not text is left out', async () => {
  for (const body of [[], { accounts: true }, { mode: 'lan' }, { mode: 'lan', lanToken: 7 }, { mode: 'other' }]) {
    loadPage('index.html', { routes: { 'GET /api/auth/status': { body } } });
    assert.deepEqual(await (await freshSession()).loadPosture(), { mode: 'guest' }, JSON.stringify(body));
  }
  loadPage('index.html', { routes: { 'GET /api/auth/status': { body: { mode: 'public', portfolioUrl: 7 } } } });
  assert.deepEqual(await (await freshSession()).loadPosture(), { mode: 'public' });
});

test('a posture answer with no content type reads as guest', async () => {
  loadPage('index.html');
  globalThis.fetch = async () => new Response(null, { status: 200 });
  const session = await freshSession();
  assert.deepEqual(await session.loadPosture(), { mode: 'guest' });
});

test('nobody is signed in when the server refuses /api/auth/me', async () => {
  loadPage('index.html', {
    routes: { ...PUBLIC, 'GET /api/auth/me': { status: 401, body: { error: 'Sign in first' } } },
    storage: { osrs_api_token: 'stale-token' },
  });
  const session = await freshSession();
  assert.equal((await session.loadSession()).account, null);
  assert.equal(await session.hasAccountToken(), true);
});

test('a session without a token asks for no account', async () => {
  const page = loadPage('index.html', { routes: { ...PUBLIC, 'GET /api/auth/me': { body: ACCOUNT } } });
  const session = await freshSession();
  assert.equal((await session.loadSession()).account, null);
  assert.deepEqual(page.requests.map((r) => r.url), ['/api/auth/status']);
  assert.equal(await session.hasAccountToken(), false);
});

test('an account holds the claim on the name it plays as, however the name is typed', async () => {
  loadPage('index.html', {
    routes: { ...PUBLIC, 'GET /api/auth/me': { body: ACCOUNT } },
    storage: { osrs_api_token: 'account-token', osrs_current_user: 'LYNX\u00A0Titan' },
  });
  const session = await freshSession();
  const first = await session.loadSession();
  assert.deepEqual([first.account?.username, first.playingAs, first.claimed], ['pilot', 'LYNX\u00A0Titan', true]);
  session.playAs('Zezima');
  assert.equal((await session.loadSession()).claimed, false);
  session.stopPlayingAs();
  assert.deepEqual(await session.loadSession(), { posture: { mode: 'public' }, account: ACCOUNT, playingAs: null, claimed: false });
});

test('a LAN host hands its browser the LAN token, and a token already held is kept', async () => {
  const lan = { 'GET /api/auth/status': { body: { mode: 'lan', accounts: false, lanToken: 'lan-token' } } };
  const fresh = loadPage('index.html', { routes: lan });
  const session = await freshSession();
  assert.equal((await session.loadSession()).account, null);
  assert.equal(fresh.window.localStorage.getItem('osrs_api_token'), 'lan-token');
  assert.equal(await session.hasAccountToken(), false);

  const held = loadPage('index.html', { routes: lan, storage: { osrs_api_token: 'older-token' } });
  await (await freshSession()).loadSession();
  assert.equal(held.window.localStorage.getItem('osrs_api_token'), 'older-token');
});

test('releasing sends the name it is given, whatever name is stored by then, and a refusal says why', async () => {
  const page = loadPage('index.html', {
    routes: { ...PUBLIC, 'POST /api/auth/release': { body: { ...ACCOUNT, rsns: [] } } },
    storage: { osrs_api_token: 'account-token', osrs_current_user: 'Zezima' },
  });
  const session = await freshSession();
  await session.releasePlayingAs('Lynx Titan');
  assert.deepEqual(page.requests, [{ method: 'POST', url: '/api/auth/release', body: { rsn: 'Lynx Titan' } }]);

  page.routes['POST /api/auth/release'] = { status: 403, body: { error: 'Forbidden - claim this RSN on your account first' } };
  await assert.rejects(session.releasePlayingAs('Lynx Titan'), { message: 'Forbidden - claim this RSN on your account first' });
  page.routes['POST /api/auth/release'] = { status: 500, body: {} };
  await assert.rejects(session.releasePlayingAs('Lynx Titan'), { message: 'Could not release that name' });
});
