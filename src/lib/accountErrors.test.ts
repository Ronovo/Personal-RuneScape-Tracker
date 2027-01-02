import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { mintAccountToken } from './auth.js';
import { QUESTION, reply, sendJson, startApp } from './testApp.test.js';
import { openAccounts } from './accounts.js';

const SECRET = 'account-errors-secret';
const { base, settings } = await startApp({ JWT_SECRET: SECRET });
const users = openAccounts(settings.usersDir);

async function post(route: string, body: unknown, token?: string): Promise<object> {
  return reply(await sendJson(base, 'POST', route, body, token));
}

function apiToken(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT({ typ: 'api', ...claims }).setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(SECRET));
}

async function register(username: string): Promise<{ id: string; token: string }> {
  const user = await users.registerUser(username, 'correct horse', QUESTION, 'smith');
  return { id: user.id, token: await mintAccountToken(SECRET, user.id, user.tokenVersion) };
}

test('account requests that are not JSON are refused', async () => {
  const res = await fetch(`${base}/api/auth/reset-question`, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: 'username=zezima' });
  assert.deepEqual(await reply(res), { status: 400, error: 'Invalid JSON body' });
});

test('bankrolls must be an object of named buckets, and not too many', async () => {
  const { token } = await register('bank-checks');
  for (const bankrolls of [undefined, [], 'lots']) {
    assert.deepEqual(await post('/api/auth/bankrolls', { bankrolls }, token),
      { status: 400, error: 'Invalid JSON body' });
  }
  const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`p${i}`, { value: 1, savedAt: 1 }]));
  assert.deepEqual(await post('/api/auth/bankrolls', { bankrolls: many }, token),
    { status: 400, error: 'Too many bankrolls' });
});

test('a reset needs a username, and an answer of a sensible length', async () => {
  for (const username of [undefined, '   ', 'x'.repeat(21)]) {
    assert.deepEqual(await post('/api/auth/reset-question', { username }), { status: 400, error: 'Enter your username' });
  }
  for (const answer of [undefined, 'x'.repeat(201)]) {
    assert.deepEqual(await post('/api/auth/reset-password', { username: 'anyone', password: 'new password', answer }),
      { status: 400, error: 'That answer is wrong' });
  }
});

test('an account token must name a live account at its current version', async () => {
  const { id } = await register('token-checks');
  for (const claims of [{ scope: 'user' }, { scope: 'user', sub: 'no-such-account' }, { scope: 'user', sub: id, ver: 3 }]) {
    const res = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${await apiToken(claims)}` } });
    assert.equal(res.status, 401, JSON.stringify(claims));
  }
});
