import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, scryptSync } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tempDir } from './testApp.test.js';
import { MAX_REGISTRATIONS, REGISTRATION_WINDOW_SECONDS, TOO_MANY_REGISTRATIONS, openAccounts } from './accounts.js';
import { LOCKED_OUT, LOCK_SECONDS, MAX_FAILURES } from './loginLimiter.js';
import { SECURITY_QUESTIONS } from '../shared/securityQuestions.js';

const usersTmp = await tempDir();
let clock = 0;
const {
  records, registerUser, loginUser, mergeBankrolls, portfolioUser, resetPassword, linkPortfolio, securityQuestionFor,
  getUserByPortfolioSub,
} = openAccounts(usersTmp, () => clock);

// Every test starts past the last one's sign-up window and login locks.
beforeEach(() => {
  clock += REGISTRATION_WINDOW_SECONDS * 1000 + 1;
});

const QUESTION = SECURITY_QUESTIONS[1]!;

function register(username: string, password = 'long-password') {
  return registerUser(username, password, QUESTION, 'Rex');
}

async function storedFile(userId: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(path.join(usersTmp, `${userId}.json`), 'utf8'));
}

test('register and login round-trip', async () => {
  const created = await register('roundtrip');
  assert.ok(created.id);
  assert.equal(created.username, 'roundtrip');
  assert.deepEqual(created.rsns, []);

  const loggedIn = await loginUser('ROUNDTRIP', 'long-password');
  assert.equal(loggedIn.id, created.id);
});

test('an account id nobody has reads as no account', async () => {
  assert.equal(await records.read('missing-id'), null);
});

test('registerUser only takes plain usernames', async () => {
  for (const username of ['ab', 'a'.repeat(21), 'has space', '../../sync/victim', 'a/b', 'me@example.com']) {
    await assert.rejects(() => register(username), /Usernames are 3-20/, username);
  }
});

test('registerUser needs a listed security question and an answer', async () => {
  await assert.rejects(() => registerUser('noquestion', 'long-password', 'Favorite color?', 'blue'), /Pick a security question/);
  await assert.rejects(() => registerUser('noanswer', 'long-password', QUESTION, '   '), /Answer your security question/);
});

test('a security answer over the length limit is refused', async () => {
  await assert.rejects(registerUser('long-answer', 'correct horse', QUESTION, 'x'.repeat(201)),
    { statusCode: 400, message: /^Keep the security answer to \d+ characters or fewer$/ });
});

test('the username index is stored under a hash, not the name itself', async () => {
  await register('Indexed');
  const digest = createHash('sha256').update('indexed').digest('hex');
  const entries = await fs.readdir(path.join(usersTmp, 'by-username'));
  assert.ok(entries.includes(`${digest}.json`));
  assert.ok(!entries.includes('Indexed.json'));
});

test('a new password needs 8-128 characters and a symbol', async () => {
  for (const password of ['short-1', `${'x'.repeat(128)}!`, 'nosymbols123', '', '\u{1F600}'.repeat(4)]) {
    await assert.rejects(() => register('ruled', password), /Passwords are 8-128 characters with at least one symbol/, password);
  }
  assert.equal((await register('ruled', `${'x'.repeat(127)}!`)).username, 'ruled');
  await assert.rejects(() => resetPassword('ruled', 'rex', 'nosymbols123'), /with at least one symbol/);
});

// Usernames are hashed into the index path, so a login attempt can't read
// outside the users directory.
test('loginUser rejects path-shaped names with the same 401 as a wrong password', async () => {
  await assert.rejects(() => loginUser('a@x.co/../../sync-decoy/victim', 'long-password'),
    { statusCode: 401, message: 'Invalid username or password' });
});

// Registration is two writes. If it dies between them the name is held by an
// id that resolves to nothing; that must be re-claimable, not a permanent lockout.
test('an index entry pointing at a missing account does not block registration', async () => {
  const user = await register('halfway');
  await fs.rm(path.join(usersTmp, `${user.id}.json`));

  const retried = await register('halfway', 'different-password');
  assert.notEqual(retried.id, user.id);
  assert.equal((await loginUser('halfway', 'different-password')).id, retried.id);
});

test('a live account still blocks a second registration on the same name', async () => {
  await register('taken');
  await assert.rejects(() => register('TAKEN'), /That username is taken/);
});

test('one name registered twice at once makes one account', async () => {
  const results = await Promise.allSettled([register('twin'), register('twin')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
});

test('a password hashed at an older cost still logs in', async () => {
  const user = await register('older-cost');
  const hash = scryptSync('long-password', 'a-salt', 64, { N: 16_384, r: 8, p: 1 }).toString('base64');
  await fs.writeFile(path.join(usersTmp, `${user.id}.json`),
    JSON.stringify({ ...await storedFile(user.id), passwordHash: `scrypt:16384:8:1:a-salt:${hash}` }));
  assert.equal((await loginUser('older-cost', 'long-password')).id, user.id);
});

test('wrong passwords in a row lock the username, right password or not, until the lock runs out', async () => {
  const user = await register('lockme');
  for (let tries = 0; tries < MAX_FAILURES; tries++) {
    await assert.rejects(loginUser('LockMe', 'wrong-password'), { statusCode: 401 });
  }
  await assert.rejects(loginUser('lockme', 'long-password'), { statusCode: 429, message: LOCKED_OUT });
  clock += LOCK_SECONDS * 1000 - 1;
  await assert.rejects(loginUser('lockme', 'long-password'), { statusCode: 429 });
  clock += 1;
  assert.equal((await loginUser('lockme', 'long-password')).id, user.id);
});

test('a username spelled with a character the lookup drops shares the lock', async () => {
  await register('padlock');
  for (let tries = 0; tries < MAX_FAILURES; tries++) {
    await assert.rejects(loginUser('padlock', 'wrong-password'), { statusCode: 401 });
  }
  await assert.rejects(loginUser('padlock\uFEFF', 'long-password'), { statusCode: 429, message: LOCKED_OUT });
  await assert.rejects(loginUser('\uFEFFPadLock', 'wrong-password'), { statusCode: 429 });
});

test('a right password forgets the wrong ones before it', async () => {
  const user = await register('forgiven');
  for (let round = 0; round < 2; round++) {
    for (let tries = 0; tries < MAX_FAILURES - 1; tries++) {
      await assert.rejects(loginUser('forgiven', 'wrong-password'), { statusCode: 401 });
    }
    assert.equal((await loginUser('forgiven', 'long-password')).id, user.id);
  }
});

test('wrong passwords are forgotten a minute after the last one', async () => {
  const user = await register('patient');
  for (let tries = 0; tries < MAX_FAILURES - 1; tries++) {
    await assert.rejects(loginUser('patient', 'wrong-password'), { statusCode: 401 });
  }
  clock += LOCK_SECONDS * 1000;
  await assert.rejects(loginUser('patient', 'wrong-password'), { statusCode: 401 });
  assert.equal((await loginUser('patient', 'long-password')).id, user.id);
});

test('wrong passwords sent together cannot all slip in under the lock, and a name nobody has locks too', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: MAX_FAILURES * 2 }, () => loginUser('nobody-here', 'wrong-password')));
  const codes = results.map((r) => (r.status === 'rejected' ? (r.reason as { statusCode?: number }).statusCode : 200));
  assert.deepEqual(codes.sort(), [...Array<number>(MAX_FAILURES).fill(401), ...Array<number>(MAX_FAILURES).fill(429)]);
});

test('sign-ups are capped, a taken name gives its place back, and portfolio accounts do not count', async () => {
  await portfolioUser('cap-sub', 'capper');
  for (let n = 0; n < MAX_REGISTRATIONS - 1; n++) {
    await register(`cap-${n}`);
  }
  await assert.rejects(register('cap-0'), { statusCode: 409 });
  await register('cap-last');
  await assert.rejects(register('cap-over'), { statusCode: 429, message: TOO_MANY_REGISTRATIONS });
  await assert.rejects(register('no'), /Usernames are 3-20/, 'a name that breaks the rules is told so, not that the cap is reached');

  clock += REGISTRATION_WINDOW_SECONDS * 1000 - 1;
  await assert.rejects(register('cap-over'), { statusCode: 429 });
  clock += 1;
  assert.equal((await register('cap-over')).username, 'cap-over');
});

test('a stored password hash that cannot be read never logs in', async () => {
  const user = await register('broken-hash');
  for (const passwordHash of ['plaintext', 'scrypt:1:2:3', 'scrypt:x:8:1:salt:aGFzaA==']) {
    await fs.writeFile(path.join(usersTmp, `${user.id}.json`), JSON.stringify({ ...await storedFile(user.id), passwordHash }));
    await assert.rejects(loginUser('broken-hash', 'long-password'), { statusCode: 401 });
  }
});

test('an account file without an id, a username or a password hash is an error, not an account', async () => {
  const user = await register('damaged');
  await fs.writeFile(path.join(usersTmp, `${user.id}.json`), JSON.stringify({ id: user.id, username: 'damaged' }));
  await assert.rejects(loginUser('damaged', 'long-password'), /Unreadable account file/);
});

test('an account file from before this version loads, without the fields that are gone', async () => {
  const user = await register('older');
  await fs.writeFile(path.join(usersTmp, `${user.id}.json`), JSON.stringify({
    id: user.id, username: 'older', passwordHash: user.passwordHash, accountHash: '42', rsns: ['zezima', 7],
    bankrolls: { zezima: { value: 5, savedAt: 1 }, junk: 'x' },
  }));
  const stored = await records.read(user.id);
  assert.deepEqual(stored?.rsns, ['zezima']);
  assert.deepEqual({ ...stored?.bankrolls }, { zezima: { value: 5, savedAt: 1 } });
  assert.equal(stored?.createdAt, '');
  assert.equal(stored && 'accountHash' in stored, false);
});

test('the right security answer resets the password and stamps the change', async () => {
  const user = await register('forgetful');
  assert.equal(await securityQuestionFor('Forgetful'), QUESTION);
  await assert.rejects(() => resetPassword('forgetful', 'cat', 'new-password'), /That answer is wrong/);
  await resetPassword('forgetful', '  REX ', 'new-password');
  assert.equal((await loginUser('forgetful', 'new-password')).id, user.id);
  assert.equal((await records.read(user.id))?.tokenVersion, 1);
});

test('wrong answers lock resets for a while', async () => {
  await register('locked');
  for (let i = 0; i < 5; i++) {
    await assert.rejects(() => resetPassword('locked', 'cat', 'new-password'), /That answer is wrong/);
  }
  await assert.rejects(() => resetPassword('locked', 'rex', 'new-password'), /Too many wrong answers/);
});

test('wrong answers sent together still lock resets after five', async () => {
  await register('racer');
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => resetPassword('racer', 'cat', 'new-password')));
  assert.equal(results.filter((r) => r.status === 'rejected' && /That answer is wrong/.test(String(r.reason))).length, 5);
  await assert.rejects(() => resetPassword('racer', 'rex', 'new-password'), /Too many wrong answers/);
});

test('an unknown username says there is no such account', async () => {
  await assert.rejects(() => securityQuestionFor('ghost'), /no account with that username/);
  await assert.rejects(() => resetPassword('ghost', 'anything', 'new-password'), /no account with that username/);
  await register('shown');
  assert.equal(await securityQuestionFor('SHOWN'), QUESTION);
});

test('changes for an account that no longer exists are refused', async () => {
  await assert.rejects(mergeBankrolls('no-such-account', {}), { statusCode: 401 });
  await assert.rejects(linkPortfolio('no-such-account', 'sub-0'), { statusCode: 401 });
});

test('a new portfolio account login makes one account, named after it, that has no reset', async () => {
  const first = await portfolioUser('42', 'ronovo');
  assert.equal(first.username, 'ronovo');
  assert.equal((await portfolioUser('42', 'ronovo')).id, first.id);
  await register('taken2');
  assert.equal((await portfolioUser('43', 'taken2')).username, 'taken22');
  await assert.rejects(() => resetPassword('ronovo', '', 'new-password'), /logs in with the portfolio/);
});

test('a portfolio name that will not do as a username becomes "player", numbered when taken', async () => {
  assert.equal((await portfolioUser('44', 'not a name!')).username, 'player');
  assert.equal((await portfolioUser('45', '')).username, 'player2');
});

test('a portfolio link or account that stopped after its index was written can be asked for again', async () => {
  const claims = path.join(usersTmp, 'portfolio-claims');
  await fs.mkdir(claims, { recursive: true });
  const { id } = await register('halflinked');
  await fs.writeFile(path.join(claims, 'half-sub.json'), JSON.stringify({ userId: id }));
  assert.equal(await getUserByPortfolioSub('half-sub'), null);
  assert.equal((await linkPortfolio(id, 'half-sub')).portfolioSub, 'half-sub');
  assert.equal((await getUserByPortfolioSub('half-sub'))?.id, id);

  await fs.writeFile(path.join(claims, 'orphan-sub.json'), JSON.stringify({ userId: 'no-such-account' }));
  const made = await portfolioUser('orphan-sub', 'orphaned');
  assert.equal(made.username, 'orphaned');
  assert.equal((await getUserByPortfolioSub('orphan-sub'))?.id, made.id);
});

test('a portfolio account id is checked before it is used', async () => {
  assert.equal(await getUserByPortfolioSub('../escape'), null);
  const first = await register('badsub');
  await assert.rejects(linkPortfolio(first.id, '../escape'), { statusCode: 400, message: 'Invalid portfolio account' });
  await assert.rejects(portfolioUser('../escape', 'badsub'), { statusCode: 400, message: 'Invalid portfolio account' });
});

test('an account linked to one portfolio account cannot link another', async () => {
  const { id } = await register('linked-once');
  await linkPortfolio(id, 'sub-1');
  await assert.rejects(linkPortfolio(id, 'sub-2'),
    { statusCode: 409, message: 'That account is already linked to another portfolio account' });
});

test('a portfolio account already linked to one tracker account cannot be linked to another', async () => {
  const first = await register('linkedfirst');
  const second = await register('linkedsecond');
  await linkPortfolio(first.id, '77');
  await assert.rejects(() => linkPortfolio(second.id, '77'), /already linked to another tracker account/);
  assert.equal((await records.read(second.id))?.portfolioSub, undefined);
});
