import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jwtVerify } from 'jose';
import { mintLanToken } from './auth.js';
import { LOCKED_OUT, MAX_FAILURES } from './loginLimiter.js';
import { QUESTION, reply, sendJson, startApp } from './testApp.test.js';

const SECRET = 'authroutes-secret';
const guest = await startApp();
const open = await startApp({ JWT_SECRET: SECRET });
const lan = await startApp({ JWT_SECRET: SECRET, LAN_MODE: '1' });

function post(route: string, body: unknown, token?: string): Promise<Response> {
  return sendJson(open.base, 'POST', `/api/auth/${route}`, body, token);
}

test('guest posture: status reports guest and no LAN token', async () => {
  const res = await fetch(`${guest.base}/api/auth/status`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { mode: 'guest', accounts: false });
});

test('public posture: status reports accounts, /api/auth/token needs auth', async () => {
  const status = await (await fetch(`${open.base}/api/auth/status`)).json();
  assert.deepEqual(status, { mode: 'public', accounts: true });

  const mint = await fetch(`${open.base}/api/auth/token`, { method: 'POST' });
  assert.equal(mint.status, 401);
});

test('public posture: over-long password is rejected 400 before hashing', async () => {
  const res = await post('login', { username: 'lengthcap', password: 'x'.repeat(201) });
  assert.equal(res.status, 400);
});

test('auth endpoints throttle repeated attempts on the same username (429)', async () => {
  const { max } = open.settings.authRateLimit;
  const codes: number[] = [];
  for (let i = 0; i <= max; i++) {
    codes.push((await post('reset-question', { username: 'brute' })).status);
  }

  assert.ok(codes.slice(0, max).every((c) => c === 404), `expected ${max} 404s, got ${codes}`);
  assert.equal(codes[max], 429);
});

test('a login after five wrong passwords in a row is locked out, before the route limit is reached', async () => {
  const attempt = () => post('login', { username: 'lockedout', password: 'wrong-password' });
  for (let tries = 0; tries < MAX_FAILURES; tries++) {
    assert.equal((await attempt()).status, 401);
  }
  assert.deepEqual(await reply(await attempt()), { status: 429, error: LOCKED_OUT });
});

test('LAN posture: status carries the LAN token, /api/auth/token returns it unauthenticated', async () => {
  const status = (await (await fetch(`${lan.base}/api/auth/status`)).json()) as {
    mode: string;
    accounts: boolean;
    lanToken?: string;
  };
  assert.equal(status.mode, 'lan');
  assert.equal(status.accounts, false);
  assert.ok(status.lanToken);

  const { payload } = await jwtVerify(
    status.lanToken!,
    new TextEncoder().encode(SECRET),
    { algorithms: ['HS256'] },
  );
  assert.equal(payload.scope, 'all');
  assert.equal(payload.exp, undefined);

  const minted = (await (await fetch(`${lan.base}/api/auth/token`, { method: 'POST' })).json()) as { token: string };
  assert.equal(minted.token, status.lanToken);
});

test('public posture: /api/auth/me needs an account token', async () => {
  const noHeader = await fetch(`${open.base}/api/auth/me`);
  assert.equal(noHeader.status, 401);
  assert.match(noHeader.headers.get('content-type') ?? '', /application\/json/);

  const garbage = await fetch(`${open.base}/api/auth/me`, { headers: { Authorization: 'Bearer nonsense' } });
  assert.equal(garbage.status, 401);

  // The LAN token is validly signed but carries no account, so it cannot
  // answer "who am I" even where it would be honoured for sync.
  for (const app of [open, lan]) {
    const asLan = await fetch(`${app.base}/api/auth/me`, { headers: { Authorization: `Bearer ${await mintLanToken(SECRET)}` } });
    assert.equal(asLan.status, 401);
  }
});

test('public posture: register then /api/auth/me round-trips the account', async () => {
  const created = await post('register', { username: 'round', password: 'long-password', question: QUESTION, answer: 'rex' });
  assert.equal(created.status, 201);
  const { token, user } = await created.json() as { token: string; user: { username: string } };
  assert.equal(user.username, 'round');

  const me = await fetch(`${open.base}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(me.status, 200);
  const body = await me.json() as { username: string; rsns: string[] };
  assert.equal(body.username, 'round');
  assert.deepEqual(body.rsns, [], 'a fresh account has claimed nothing');

  const minted = await fetch(`${open.base}/api/auth/token`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(minted.status, 200);
  const { token: plugin } = await minted.json() as { token: string };
  const reused = await fetch(`${open.base}/api/auth/me`, { headers: { Authorization: `Bearer ${plugin}` } });
  assert.equal(reused.status, 200);
});

test('public posture: registration rejects a bad username, a short password, no question and a duplicate', async () => {
  const register = (body: unknown) => post('register', body);

  const security = { question: QUESTION, answer: 'rex' };
  assert.equal((await register({ username: 'not a name!', password: 'long-password', ...security })).status, 400);
  assert.equal((await register({ username: 'shortpw', password: 'abc', ...security })).status, 400);
  assert.equal((await register({ username: 'noquestion', password: 'long-password' })).status, 400);
  assert.deepEqual(await reply(await register({ username: 'numberanswer', password: 'long-password', question: QUESTION, answer: 42 })),
    { status: 400, error: 'Answer your security question' });
  assert.equal((await register({ username: 'dupe', password: 'long-password', ...security })).status, 201);
  assert.equal((await register({ username: 'DUPE', password: 'long-password', ...security })).status, 409);
  assert.equal((await register({ username: 'nopass' })).status, 400);
  assert.equal((await register('a string, not an object')).status, 400);
});

test('a posture without accounts answers 404 on sign-up, login and both reset steps', async () => {
  for (const app of [guest, lan]) {
    for (const route of ['register', 'login', 'reset-question', 'reset-password']) {
      const res = await sendJson(app.base, 'POST', `/api/auth/${route}`, { username: 'nobody', password: 'long-password' });
      assert.deepEqual(await reply(res),
        { status: 404, error: 'Accounts are not enabled on this server' }, `${app.settings.posture} ${route}`);
    }
  }
});

test('a guest server has no tokens to mint or accounts to show', async () => {
  for (const [method, route] of [['POST', 'token'], ['GET', 'me'], ['POST', 'bankrolls'], ['POST', 'release']] as const) {
    const res = await fetch(`${guest.base}/api/auth/${route}`, { method, headers: { Authorization: 'Bearer anything' } });
    assert.equal(res.status, 401, route);
  }
});

test('public posture: a password reset needs the security answer and retires old tokens', async () => {
  const created = await post('register', { username: 'resetme', password: 'long-password', question: QUESTION, answer: 'Smith' });
  const { token } = await created.json() as { token: string };

  assert.deepEqual(await (await post('reset-question', { username: 'resetme' })).json(), { question: QUESTION });
  assert.equal((await post('reset-password', { username: 'resetme', answer: 'jones', password: 'new-password' })).status, 400);
  const tooLong = await post('reset-password', { username: 'resetme', answer: 'x'.repeat(101), password: 'new-password' });
  assert.deepEqual(await reply(tooLong), { status: 400, error: 'That answer is wrong' });
  const padded = `${' '.repeat(200)}SMITH${' '.repeat(200)}`;
  assert.equal((await post('reset-password', { username: 'resetme', answer: padded, password: 'new-password' })).status, 200);

  const me = await fetch(`${open.base}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(me.status, 401, 'the token from before the reset no longer works');
  const login = await post('login', { username: 'resetme', password: 'new-password' });
  const { token: fresh } = await login.json() as { token: string };
  assert.equal((await fetch(`${open.base}/api/auth/me`, { headers: { Authorization: `Bearer ${fresh}` } })).status, 200);
});

test('public posture: releasing a name takes it off the account and deletes that player\'s data', async () => {
  const send = (method: string, route: string, body: unknown, token?: string) => sendJson(open.base, method, route, body, token);
  const created = await send('POST', '/api/auth/register', { username: 'releaser', password: 'long-password', question: QUESTION, answer: 'rex' });
  const { token } = await created.json() as { token: string };
  const quests = [{ id: 1, name: "Cook's Assistant", state: 'FINISHED' }];
  assert.equal((await send('POST', '/api/sync/quests', { username: 'Let Go', accountHash: '9001', quests }, token)).status, 200);
  assert.equal((await send('PUT', '/api/watchlist/Let%20Go', { itemIds: [4151] }, token)).status, 200);

  assert.equal((await send('POST', '/api/auth/release', { rsn: 'Let Go' })).status, 401);
  assert.equal((await send('POST', '/api/auth/release', {}, token)).status, 400);
  const released = await send('POST', '/api/auth/release', { rsn: 'Let Go' }, token);
  assert.equal(released.status, 200);
  assert.deepEqual((await released.json() as { username: string; rsns: string[] }).rsns, []);

  const auth = { headers: { Authorization: `Bearer ${token}` } };
  assert.equal((await fetch(`${open.base}/api/quests/Let%20Go`, auth)).status, 403);
  const achievementDiary = [{ area: 'ARDOUGNE', tier: 'ELITE', complete: true }];
  assert.equal((await send('POST', '/api/sync/diaries', { username: 'Let Go', accountHash: '9001', achievementDiary }, token)).status, 200);
  assert.equal((await fetch(`${open.base}/api/quests/Let%20Go`, auth)).status, 404);
  assert.deepEqual(await (await fetch(`${open.base}/api/watchlist/Let%20Go`, auth)).json(), { itemIds: [] });
});
