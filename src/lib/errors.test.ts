import { test } from 'node:test';
import assert from 'node:assert/strict';
import { httpError } from './errors.js';

test('httpError tags an Error with a numeric statusCode', () => {
  const err = httpError('nope', 404);
  assert.ok(err instanceof Error);
  assert.equal(err.message, 'nope');
  assert.equal(err.statusCode, 404);
});
