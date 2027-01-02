import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { SettingsError, readSettings } from './settings.js';

test('no JWT secret is the guest posture, a secret is public, and LAN mode on top of it is LAN', () => {
  assert.equal(readSettings({}).posture, 'guest');
  assert.equal(readSettings({ JWT_SECRET: '   ' }).posture, 'guest');

  const open = readSettings({ JWT_SECRET: ' a-secret ' });
  assert.equal(open.posture, 'public');
  assert.equal(open.posture === 'public' && open.jwtSecret, 'a-secret');
  assert.equal(open.posture === 'public' && open.portfolio, null);

  for (const on of ['1', 'true', ' 1 ']) {
    assert.equal(readSettings({ JWT_SECRET: 'a-secret', LAN_MODE: on }).posture, 'lan', on);
  }
  for (const off of [undefined, '', '  ', '0', 'false']) {
    assert.equal(readSettings({ JWT_SECRET: 'a-secret', LAN_MODE: off }).posture, 'public', String(off));
  }
});

test('a LAN_MODE value that is neither on nor off is refused, so a typo cannot turn LAN mode on', () => {
  for (const value of ['yes', 'TRUE', 'off', '2']) {
    assert.throws(() => readSettings({ JWT_SECRET: 'a-secret', LAN_MODE: value }),
      (error) => error instanceof SettingsError && /LAN_MODE must be 1 or true/.test(error.message), value);
  }
});

test('portfolio login is read with its address trimmed of trailing slashes', () => {
  const settings = readSettings({
    JWT_SECRET: 'a-secret', PORTFOLIO_SSO_URL: ' https://portfolio.test// ', PORTFOLIO_SSO_PUBLIC_KEY: ' key ',
  });
  assert.deepEqual(settings.posture === 'public' && settings.portfolio, { url: 'https://portfolio.test', publicKey: 'key' });
});

test('settings that contradict each other or cannot be read are refused', () => {
  const both = { PORTFOLIO_SSO_URL: 'https://portfolio.test', PORTFOLIO_SSO_PUBLIC_KEY: 'key' };
  const refused: Array<[Record<string, string>, RegExp]> = [
    [{ LAN_MODE: '1' }, /LAN_MODE needs JWT_SECRET/],
    [{ JWT_SECRET: 's', PORTFOLIO_SSO_URL: 'https://portfolio.test' }, /must be set together/],
    [{ JWT_SECRET: 's', PORTFOLIO_SSO_PUBLIC_KEY: 'key' }, /must be set together/],
    [both, /Portfolio login needs JWT_SECRET/],
    [{ ...both, JWT_SECRET: 's', LAN_MODE: '1' }, /LAN_MODE has none/],
    [{ ...both, JWT_SECRET: 's', PORTFOLIO_SSO_URL: 'not an address' }, /PORTFOLIO_SSO_URL is not a URL/],
  ];
  for (const [env, message] of refused) {
    assert.throws(() => readSettings(env), (error) => error instanceof SettingsError && message.test(error.message),
      JSON.stringify(env));
  }
});

test('a blank or junk limit is the default, and an explicit 0 is kept', () => {
  const cases: Array<[string | undefined, number]> = [
    [undefined, 120], ['', 120], ['   ', 120], ['not-a-number', 120], ['0', 0], ['5', 5], [' 42 ', 42],
  ];
  for (const [value, expected] of cases) {
    assert.equal(readSettings({ RATE_LIMIT_MAX: value }).rateLimit.max, expected, `value ${JSON.stringify(value)}`);
  }
  assert.deepEqual(readSettings({}).authRateLimit, { windowMs: 60_000, max: 10 });
  assert.deepEqual(readSettings({ AUTH_RATE_LIMIT_MAX: '3', AUTH_RATE_LIMIT_WINDOW_MS: '500', RATE_LIMIT_WINDOW_MS: '9' }),
    { ...readSettings({}), authRateLimit: { windowMs: 500, max: 3 }, rateLimit: { windowMs: 9, max: 120 } });
});

test('TRUST_PROXY takes a hop count or a named preset', () => {
  assert.equal(readSettings({ TRUST_PROXY: '2' }).trustProxy, 2);
  assert.equal(readSettings({ TRUST_PROXY: 'loopback' }).trustProxy, 'loopback');
  assert.equal(readSettings({ TRUST_PROXY: '  ' }).trustProxy, null);
});

test('the names a caller without an account may use are folded, and none means any', () => {
  assert.deepEqual([...readSettings({ SYNC_ALLOWED_USERS: 'Zezima, ,Lynx\u00A0Titan' }).syncAllowedRsns], ['zezima', 'lynx titan']);
  assert.equal(readSettings({ SYNC_ALLOWED_USERS: '  ' }).syncAllowedRsns.size, 0);
  assert.equal(readSettings({}).syncAllowedRsns.size, 0);
});

test('data folders default to data/ at the repo root, and the port to 4123', () => {
  const defaults = readSettings({});
  for (const [dir, name] of [[defaults.syncDir, 'sync'], [defaults.watchlistDir, 'watchlist'], [defaults.usersDir, 'users']] as const) {
    assert.equal(path.basename(dir), name);
    assert.equal(path.basename(path.dirname(dir)), 'data');
  }
  assert.equal(defaults.port, 4123);

  const set = readSettings({ SYNC_DATA_DIR: '/s', WATCHLIST_DATA_DIR: '/w', USERS_DATA_DIR: '/u', PORT: '8080' });
  assert.deepEqual([set.syncDir, set.watchlistDir, set.usersDir, set.port], ['/s', '/w', '/u', 8080]);
});

test('the upstream contact is the one a deployer sets, or the project repo', () => {
  const contact = (value: string | undefined): string => readSettings({ WIKI_API_CONTACT: value }).wikiContact;
  assert.equal(contact('  ops@example.test  '), 'ops@example.test');
  assert.equal(contact('   '), 'https://github.com/Ronovo/Personal-RuneScape-Tracker');
  assert.equal(contact(undefined), 'https://github.com/Ronovo/Personal-RuneScape-Tracker');
});
