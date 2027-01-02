/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();

Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  },
});

const { getBankroll, setBankroll } = await import('./identity.js');

function savedAt(): string | undefined {
  return [...store.entries()].find(([key]) => key.startsWith('osrs_bankroll_saved_at'))?.[1];
}

test('saving the same bankroll again keeps its old timestamp', async () => {
  setBankroll(5000);
  const first = savedAt();
  assert.ok(first);
  await new Promise((resolve) => setTimeout(resolve, 5));
  setBankroll(5000);
  assert.equal(savedAt(), first);
  assert.equal(getBankroll(), 5000);
});

test('a changed bankroll gets a new timestamp', async () => {
  setBankroll(5000);
  const first = savedAt();
  await new Promise((resolve) => setTimeout(resolve, 5));
  setBankroll(6000);
  assert.notEqual(savedAt(), first);
});
