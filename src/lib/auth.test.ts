import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request } from 'express';
import { SignJWT, decodeJwt } from 'jose';
import { extractBearerToken, mintAccountToken, mintLanToken, readApiToken } from './auth.js';

const SECRET = 'test-jwt-secret-for-auth-suite';

function fakeReq(authorization?: string): Request {
  return { headers: { authorization } } as Request;
}

function signed(claims: Record<string, unknown>, secret = SECRET): Promise<string> {
  return new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(new TextEncoder().encode(secret));
}

test('an account token names its account and version, and lasts 90 days', async () => {
  const token = await mintAccountToken(SECRET, 'account-1', 3);
  assert.deepEqual(await readApiToken(SECRET, token), { kind: 'account', accountId: 'account-1', version: 3 });
  const { iat, exp } = decodeJwt(token);
  assert.equal(exp! - iat!, 90 * 24 * 60 * 60);
});

test('the LAN token is the same every mint and never expires', async () => {
  const token = await mintLanToken(SECRET);
  assert.equal(await mintLanToken(SECRET), token);
  assert.equal(decodeJwt(token).exp, undefined);
  assert.deepEqual(await readApiToken(SECRET, token), { kind: 'lan' });
});

test('a token from another secret, a garbage token and an expired one say nothing', async () => {
  const expired = await new SignJWT({ typ: 'api' }).setProtectedHeader({ alg: 'HS256' }).setSubject('account-1')
    .setExpirationTime('-10s').sign(new TextEncoder().encode(SECRET));
  for (const token of ['not-a-jwt', 'a.b.c', await mintLanToken('another-secret'), expired]) {
    assert.equal(await readApiToken(SECRET, token), null, token);
  }
});

test('a signed token says nothing unless it is an API token for an account or for the LAN', async () => {
  for (const claims of [
    { typ: 'session', sub: 'account-1' }, { typ: 'api', scope: 'user' }, { typ: 'api', sub: '' },
    { typ: 'api', sub: 'account-1', ver: 'two' },
  ]) {
    assert.equal(await readApiToken(SECRET, await signed(claims)), null, JSON.stringify(claims));
  }
  assert.deepEqual(await readApiToken(SECRET, await signed({ typ: 'api', sub: 'account-1' })),
    { kind: 'account', accountId: 'account-1', version: 0 });
});

test('extractBearerToken parses Authorization header', () => {
  assert.equal(extractBearerToken(fakeReq('Bearer abc.def.ghi')), 'abc.def.ghi');
  assert.equal(extractBearerToken(fakeReq('Bearer    ')), undefined);
  assert.equal(extractBearerToken(fakeReq('Basic abc')), undefined);
  assert.equal(extractBearerToken(fakeReq(undefined)), undefined);
});
