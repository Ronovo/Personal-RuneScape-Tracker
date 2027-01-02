import { jsonFields, openStore } from './jsonStore.js';
import type { JsonStore } from './jsonStore.js';

/** Which account holds a key: a username, an RSN, an account hash or a portfolio account. */
export interface Claim {
  userId: string;
}

function parseClaim(raw: unknown): Claim {
  const userId = jsonFields(raw)?.userId;
  if (typeof userId !== 'string') {
    throw new Error('Unreadable claim file');
  }
  return { userId };
}

export function openClaims(dir: string): JsonStore<Claim> {
  return openStore(dir, parseClaim);
}
