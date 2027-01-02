import { after } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { readSettings } from './settings.js';
import type { Settings } from './settings.js';
import { SECURITY_QUESTIONS } from '../shared/securityQuestions.js';

export const QUESTION: string = SECURITY_QUESTIONS[0]!;

export interface TestApp {
  base: string;
  settings: Settings;
}

/** A folder under the temp folder, removed when the test file ends. */
export async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'osrs-tracker-test-'));
  after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

/** Sends a JSON body to the app at base, with the token as its bearer when there is one. */
export function sendJson(base: string, method: string, route: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

/** A response's status beside the fields of its JSON body. */
export async function reply(res: Response): Promise<object> {
  return { status: res.status, ...(await res.json() as object) };
}

/**
 * Starts the app with these environment settings on a free port, with the /api rate limit off and its data in
 * temp folders unless env names others. Closed when the test file ends.
 */
export async function startApp(
  env: Readonly<Record<string, string>> = {},
  options: Parameters<typeof createApp>[1] = {},
): Promise<TestApp> {
  const root = await tempDir();
  const settings = readSettings({
    RATE_LIMIT_MAX: '0',
    SYNC_DATA_DIR: path.join(root, 'sync'),
    WATCHLIST_DATA_DIR: path.join(root, 'watchlist'),
    USERS_DATA_DIR: path.join(root, 'users'),
    ...env,
  });
  const server = createApp(settings, options).listen(0);
  await new Promise<void>((resolve) => {
    server.once('listening', resolve);
  });
  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The test app is not listening on a port');
  }
  return { base: `http://127.0.0.1:${address.port}`, settings };
}
