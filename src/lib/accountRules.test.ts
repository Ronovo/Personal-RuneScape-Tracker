// Holds the tracker's account rules to ronovo_portfolio_auth's. The fixture is what `npm run import:account-rules`
// read out of the package: its numbers and texts, and what its own checks made of each sample.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_REGISTRATIONS, MAX_RESET_FAILURES, REGISTRATION_WINDOW_SECONDS, RESET_LOCK_MS, TOO_MANY_REGISTRATIONS, openAccounts,
} from './accounts.js';
import { LOCKED_OUT, LOCK_SECONDS, MAX_FAILURES } from './loginLimiter.js';
import { QUESTION, tempDir } from './testApp.test.js';
import {
  MAX_PASSWORD_LENGTH, MAX_USERNAME_LENGTH, MIN_PASSWORD_LENGTH, MIN_USERNAME_LENGTH, PASSWORD_RULE, USERNAME_RULE,
  passwordAccepted, trimSpaces, usernameAccepted,
} from '../shared/accountRules.js';
import { MAX_SECURITY_ANSWER, SECURITY_QUESTIONS, answerProblem, normalizeAnswer } from '../shared/securityQuestions.js';

interface PackageRules {
  version: string;
  rules: {
    minUsernameLength: number;
    maxUsernameLength: number;
    usernameRule: string;
    minPasswordLength: number;
    maxPasswordLength: number;
    passwordRule: string;
    passwordHash: string;
    maxRegistrations: number;
    registrationWindowSeconds: number;
    tooManyRegistrations: string;
    maxLoginFailures: number;
    loginLockSeconds: number;
    lockedOut: string;
    questions: Array<string>;
    maxAnswerLength: number;
    maxResetFailures: number;
    resetLockSeconds: number;
    spaces: Array<number>;
  };
  samples: {
    usernames: Array<{ typed: string; accepted: boolean }>;
    passwords: Array<{ typed: string; accepted: boolean }>;
    answers: Array<{ typed: string; kept: string; verdict: 'ok' | 'empty' | 'long' }>;
  };
}

const { rules, samples } = JSON.parse(readFileSync(
  new URL('../../src/lib/fixtures/account-rules.json', import.meta.url), 'utf8')) as PackageRules;
const { passwordHash, spaces, ...sharedRules } = rules;

test('the numbers and texts are the package\'s', () => {
  assert.deepEqual({
    minUsernameLength: MIN_USERNAME_LENGTH,
    maxUsernameLength: MAX_USERNAME_LENGTH,
    usernameRule: USERNAME_RULE,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
    passwordRule: PASSWORD_RULE,
    maxRegistrations: MAX_REGISTRATIONS,
    registrationWindowSeconds: REGISTRATION_WINDOW_SECONDS,
    tooManyRegistrations: TOO_MANY_REGISTRATIONS,
    maxLoginFailures: MAX_FAILURES,
    loginLockSeconds: LOCK_SECONDS,
    lockedOut: LOCKED_OUT,
    questions: SECURITY_QUESTIONS,
    maxAnswerLength: MAX_SECURITY_ANSWER,
    maxResetFailures: MAX_RESET_FAILURES,
    resetLockSeconds: RESET_LOCK_MS / 1000,
  }, sharedRules);
});

test('a new password is hashed at the package\'s cost', async () => {
  const dir = await tempDir();
  const user = await openAccounts(dir).registerUser('hashed', 'long-password', QUESTION, 'rex');
  const stored = JSON.parse(await fs.readFile(path.join(dir, `${user.id}.json`), 'utf8')) as { passwordHash: string };
  assert.ok(stored.passwordHash.startsWith(`${passwordHash}:`), stored.passwordHash.slice(0, 20));
});

test('the characters trimmed and split on are the ones Python counts as spaces', () => {
  const trimmed: Array<number> = [];
  for (let code = 0; code <= 0x10ffff; code++) {
    if (trimSpaces(String.fromCodePoint(code)) === '') {
      trimmed.push(code);
    }
  }
  assert.deepEqual(trimmed, spaces);
});

test('usernames are taken and refused as the package does', () => {
  for (const { typed, accepted } of samples.usernames) {
    assert.equal(usernameAccepted(trimSpaces(typed)), accepted, JSON.stringify(typed));
  }
});

test('passwords are taken and refused as the package does', () => {
  for (const { typed, accepted } of samples.passwords) {
    assert.equal(passwordAccepted(typed), accepted, `${JSON.stringify(typed.slice(0, 12))}, ${typed.length} long`);
  }
});

test('security answers are kept and judged as the package does', () => {
  for (const { typed, kept, verdict } of samples.answers) {
    assert.equal(normalizeAnswer(typed), kept, JSON.stringify(typed.slice(0, 12)));
    assert.equal(answerProblem(SECURITY_QUESTIONS[0], typed) ?? 'ok', verdict, JSON.stringify(typed.slice(0, 12)));
  }
  assert.equal(answerProblem('Favorite color?', 'blue'), 'question');
});
