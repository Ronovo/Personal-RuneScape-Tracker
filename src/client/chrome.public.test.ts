/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, click, loadPage, runScript, settle, type Reply, type Route } from './pageHarness.test.js';
import { loadWatchlist } from './identity.js';

const STATUS = {
  'GET /api/auth/status': { body: { mode: 'public', accounts: true, portfolio: true, portfolioUrl: 'http://portfolio.test' } },
  'GET http://portfolio.test/sso/me': { body: { username: 'Gambler' } },
};
const USER = { id: 'u1', username: 'pilot', rsns: ['zezima'] };

function signedIn(extra: Record<string, Route> = {}, storage: Record<string, string> = {}) {
  return loadPage('index.html', {
    routes: { ...STATUS, 'GET /api/auth/me': { body: USER }, 'POST /api/auth/bankrolls': { body: { bankrolls: {} } }, ...extra },
    storage: { osrs_api_token: 'account-token', ...storage },
  });
}

test('a signed-out visitor is offered log in, the portfolio and register, but not Playing as', async () => {
  const page = loadPage('index.html', { routes: STATUS });
  await runScript(page, './chrome.js');
  assert.equal(page.window.document.getElementById('sessionUsernameInput'), null);
  assert.equal(byId(page, 'authPortfolioBtn').textContent, 'Log in as Gambler');
  click(page, 'authLoginBtn');
  click(page, 'authRegisterBtn');
  click(page, 'authPortfolioBtn');
  assert.equal(page.navigations.length, 3);
});

test('a signed-in account sees its name and whether Playing as is claimed', async () => {
  const page = signedIn({}, { osrs_current_user: 'Zezima' });
  await runScript(page, './chrome.js');
  const { document } = page.window;
  assert.equal(document.querySelector('.session-account strong')?.textContent, 'pilot');
  assert.equal(document.querySelector('.session-claim')?.textContent, 'Claimed');
  assert.equal(page.requests.find((r) => r.url === '/api/auth/bankrolls')?.method, 'POST');

  click(page, 'sessionSwitchBtn');
  await settle();
  byId<HTMLInputElement>(page, 'sessionUsernameInput').value = 'Lynx Titan';
  click(page, 'sessionSetBtn');
  await settle();
  assert.equal(document.querySelector('.session-claim')?.textContent, 'Sync to claim');
});

test('releasing a claimed name asks once, then gives the name up', async () => {
  const page = signedIn(
    { 'POST /api/auth/release': { body: { ...USER, rsns: [] } }, 'GET /api/watchlist/Zezima': { body: { itemIds: [1, 2] } } },
    { osrs_current_user: 'Zezima' },
  );
  await runScript(page, './chrome.js');
  const { document } = page.window;
  const message = () => byId(page, 'authMessage');
  assert.equal(message().hidden, true);
  assert.deepEqual(await loadWatchlist(), [1, 2]);

  click(page, 'authReleaseBtn');
  assert.equal(byId(page, 'authReleaseBtn').textContent, 'Confirm release');
  assert.match(message().textContent ?? '', /^Release Zezima\? Its synced data and watchlist are deleted/);
  assert.equal(page.requests.some((r) => r.url === '/api/auth/release'), false);

  page.routes['GET /api/auth/me'] = { body: { ...USER, rsns: [] } };
  page.routes['GET /api/watchlist/Zezima'] = { status: 403, body: { error: 'Forbidden - claim this RSN on your account first' } };
  click(page, 'authReleaseBtn');
  await settle();
  assert.deepEqual(page.requests.find((r) => r.url === '/api/auth/release')?.body, { rsn: 'Zezima' });
  assert.deepEqual(await loadWatchlist(), [], 'the deleted watchlist is not shown from memory');
  assert.equal(document.querySelector('.session-claim')?.textContent, 'Sync to claim');
  assert.equal(document.getElementById('authReleaseBtn'), null);
  assert.deepEqual([message().textContent, message().classList.contains('error')], ['Released Zezima.', false]);
});

test('a release the server refuses says why and leaves the claim showing', async () => {
  const page = signedIn(
    { 'POST /api/auth/release': { status: 403, body: { error: 'Forbidden - claim this RSN on your account first' } } },
    { osrs_current_user: 'Zezima' },
  );
  await runScript(page, './chrome.js');
  click(page, 'authReleaseBtn');
  click(page, 'authReleaseBtn');
  await settle();
  const message = byId(page, 'authMessage');
  assert.deepEqual([message.textContent, message.classList.contains('error')],
    ['Forbidden - claim this RSN on your account first', true]);
  assert.equal(byId(page, 'authReleaseBtn').textContent, 'Release');
  assert.equal(byId<HTMLButtonElement>(page, 'authReleaseBtn').disabled, false);
  assert.equal(page.requests.filter((r) => r.url === '/api/auth/me').length, 1, 'nothing changed, so the header is not drawn again');
});

test('a release gives up the name the header asked about, though another tab has switched player since', async () => {
  const page = signedIn({ 'POST /api/auth/release': { body: { ...USER, rsns: [] } } }, { osrs_current_user: 'Zezima' });
  await runScript(page, './chrome.js');
  click(page, 'authReleaseBtn');
  page.window.localStorage.setItem('osrs_current_user', 'Lynx Titan');
  click(page, 'authReleaseBtn');
  await settle();
  assert.deepEqual(page.requests.find((r) => r.url === '/api/auth/release')?.body, { rsn: 'Zezima' });
});

test('a header draw that a newer one overtakes is dropped', async () => {
  const page = signedIn({}, { osrs_current_user: 'Zezima' });
  await runScript(page, './chrome.js');
  let answer: (reply: Reply) => void = () => {};
  page.routes['GET /api/auth/me'] = () => new Promise<Reply>((resolve) => { answer = resolve; });
  click(page, 'sessionSwitchBtn');
  await settle();
  click(page, 'authSignOutBtn');
  await settle();
  assert.ok(byId(page, 'authLoginBtn'));

  answer({ body: USER });
  await settle();
  assert.equal(page.window.document.querySelector('.session-account'), null);
  assert.ok(byId(page, 'authLoginBtn'));
});

test('switching player drops a release that was asked but not confirmed', async () => {
  const page = signedIn({ 'POST /api/auth/release': { body: USER } }, { osrs_current_user: 'Zezima' });
  await runScript(page, './chrome.js');
  click(page, 'authReleaseBtn');
  click(page, 'sessionSwitchBtn');
  await settle();
  assert.equal(page.window.document.getElementById('authReleaseBtn'), null);
  assert.equal(byId(page, 'authMessage').hidden, true);
  assert.equal(page.requests.some((r) => r.url === '/api/auth/release'), false);
});

test('signing out forgets the token and offers log in again', async () => {
  const page = signedIn();
  await runScript(page, './chrome.js');
  page.routes['GET /api/auth/me'] = { status: 401, body: { error: 'Unauthorized' } };
  click(page, 'authSignOutBtn');
  await settle();
  assert.equal(page.window.localStorage.getItem('osrs_api_token'), null);
  assert.ok(page.window.document.getElementById('authLoginBtn'));
});

test('an account token mints and copies a fresh plugin token', async () => {
  const page = signedIn({ 'POST /api/auth/token': { body: { token: 'plugin-token' } } });
  const copied: string[] = [];
  Object.defineProperty(page.window.navigator, 'clipboard', { value: { writeText: async (t: string) => void copied.push(t) } });
  await runScript(page, './chrome.js');
  click(page, 'authCopyTokenBtn');
  await settle();
  assert.deepEqual(copied, ['plugin-token']);
  assert.equal(page.window.localStorage.getItem('osrs_api_token'), 'plugin-token');
});

test('a portfolio login code is used once and taken out of the address bar', async () => {
  const page = loadPage('index.html', {
    search: '?portfolio=CODE&tab=x#top',
    routes: {
      ...STATUS,
      'POST /api/auth/portfolio': { body: { token: 'portfolio-token', user: USER } },
      'GET /api/auth/me': { body: USER },
      'POST /api/auth/bankrolls': { body: { bankrolls: {} } },
    },
  });
  await runScript(page, './chrome.js');
  assert.equal(page.window.location.search, '?tab=x');
  assert.equal(page.window.location.hash, '#top');
  assert.deepEqual(page.requests.filter((r) => r.url === '/api/auth/portfolio'),
    [{ method: 'POST', url: '/api/auth/portfolio', body: { code: 'CODE' } }]);
  assert.equal(page.window.localStorage.getItem('osrs_api_token'), 'portfolio-token');
  assert.equal(page.window.document.querySelector('.session-account strong')?.textContent, 'pilot');
});

test('a portfolio login that fails says why', async () => {
  const page = loadPage('index.html', {
    search: '?portfolio=OLD',
    routes: { ...STATUS, 'POST /api/auth/portfolio': { status: 400, body: { error: 'Portfolio login expired.' } } },
  });
  await runScript(page, './chrome.js');
  assert.equal(page.window.location.search, '');
  const message = byId(page, 'authMessage');
  assert.equal(message.hidden, false);
  assert.equal(message.textContent, 'Portfolio login expired.');
  assert.ok(message.classList.contains('error'));
});

test('bankrolls kept on the account replace this browser\'s and tell the page, without drawing the header again', async () => {
  const page = signedIn({
    'POST /api/auth/bankrolls': { body: { bankrolls: { zezima: { value: 5000, savedAt: 2 }, guest: { value: 10, savedAt: 1 } } } },
  }, { 'osrs_bankroll::guest': '10', osrs_current_user: 'Zezima' });
  const told: string[] = [];
  for (const event of ['osrs-bankroll-change', 'osrs-session-change']) {
    page.window.addEventListener(event, () => told.push(event));
  }
  await runScript(page, './chrome.js');
  assert.equal(page.window.localStorage.getItem('osrs_bankroll::zezima'), '5000');
  assert.deepEqual(told, ['osrs-bankroll-change']);
  assert.equal(page.requests.filter((r) => r.url === '/api/auth/me').length, 1);
});
