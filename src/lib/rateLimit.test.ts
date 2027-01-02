import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateLimit, pruneStale } from './rateLimit.js';
import type { Request, Response, NextFunction } from 'express';

function fakeReq(ip = '127.0.0.1'): Request {
  return { ip, socket: { remoteAddress: ip } } as Request;
}

function countingRes(): { res: Response; status: () => number } {
  let code = 200;
  const res = { status(c: number) { code = c; return this; }, json() { return this; } } as unknown as Response;
  return { res, status: () => code };
}

test('rateLimit returns 429 after max hits in the window', () => {
  const mw = rateLimit({ windowMs: 60_000, max: 2 });
  let status = 200;
  const res = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
  let nextCount = 0;
  const next: NextFunction = () => { nextCount++; };

  mw(fakeReq(), res, next);
  mw(fakeReq(), res, next);
  assert.equal(nextCount, 2);
  mw(fakeReq(), res, next);
  assert.equal(status, 429);
  assert.equal(nextCount, 2);
});

test('rateLimit with max 0 never blocks', () => {
  const mw = rateLimit({ windowMs: 60_000, max: 0 });
  let nextCount = 0;
  const res = {} as Response;
  for (let i = 0; i < 5; i++) mw(fakeReq(), res, () => { nextCount++; });
  assert.equal(nextCount, 5);
});

test('keyFn buckets requests separately', () => {
  const mw = rateLimit({ windowMs: 60_000, max: 1, keyFn: (req) => String(req.ip) });
  const { res, status } = countingRes();
  const noop: NextFunction = () => {};

  mw(fakeReq('1.1.1.1'), res, noop);
  mw(fakeReq('2.2.2.2'), res, noop); // different key - still allowed
  assert.equal(status(), 200);
  mw(fakeReq('1.1.1.1'), res, noop); // second hit on the first key
  assert.equal(status(), 429);
});

test('without an IP the limiter keys by the socket address, and then by one shared bucket', () => {
  const mw = rateLimit({ windowMs: 60_000, max: 1 });
  const noop: NextFunction = () => {};
  const bySocket = countingRes();
  mw({ socket: { remoteAddress: '3.3.3.3' } } as unknown as Request, bySocket.res, noop);
  mw(fakeReq('3.3.3.3'), bySocket.res, noop);
  assert.equal(bySocket.status(), 429);

  const unknown = countingRes();
  mw({ socket: {} } as unknown as Request, unknown.res, noop);
  assert.equal(unknown.status(), 200);
  mw({ socket: {} } as unknown as Request, unknown.res, noop);
  assert.equal(unknown.status(), 429);
});

test('pruneStale drops keys with only stale timestamps, keeps live ones', () => {
  const now = 1_000_000;
  const hits = new Map<string, number[]>([
    ['stale', [now - 90_000, now - 70_000]],
    ['fresh', [now - 90_000, now - 10_000]],
    ['empty', []],
  ]);
  pruneStale(hits, now, 60_000);
  assert.deepEqual([...hits.keys()], ['fresh']);
});
