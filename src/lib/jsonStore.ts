import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpError } from './errors.js';

/** A folder of JSON files, one per key. The caller checks that a key is safe as a file name. */
export interface JsonStore<T> {
  /** Null when the key was never written. A file that is there but does not parse is an error, not null. */
  read: (key: string) => Promise<T | null>;
  /** Writes to one key land whole and in the order they were asked for. */
  write: (key: string, value: T) => Promise<void>;
  remove: (key: string) => Promise<void>;
  /**
   * Runs change with the stored value while every other update of this key waits. change writes what it
   * decides to, so it also chooses the order when it writes to other stores.
   */
  update: <R>(key: string, change: (current: T | null) => Promise<R>) => Promise<R>;
}

type Chains = Map<string, Promise<unknown>>;

// Keyed by file path, so two stores opened on one folder still take turns.
const writes: Chains = new Map();
const updates: Chains = new Map();

// A job that fails doesn't hold up the next one.
function oneAtATime<R>(chains: Chains, key: string, work: () => Promise<R>): Promise<R> {
  const next = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
  chains.set(key, next);
  return next.finally(() => {
    if (chains.get(key) === next) {
      chains.delete(key);
    }
  });
}

// Temp file then rename, so a reader never sees half a file. Two renames onto one target at once fail with EPERM
// on Windows, which is why writes to a key take turns.
async function writeWhole(filePath: string, data: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  await fs.writeFile(tmp, data, 'utf8');
  try {
    await fs.rename(tmp, filePath);
  } catch (error) {
    await fs.rm(tmp, { force: true });
    throw error;
  }
}

async function readText(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

/** Opens the store in dir. parse turns a file's JSON, and the key it was stored under, into a value. */
export function openStore<T>(dir: string, parse: (raw: unknown, key: string) => T): JsonStore<T> {
  const fileFor = (key: string): string => path.resolve(dir, `${key}.json`);

  async function read(key: string): Promise<T | null> {
    const text = await readText(fileFor(key));
    return text === null ? null : parse(JSON.parse(text), key);
  }

  return {
    read,
    write: (key, value) => oneAtATime(writes, fileFor(key), () => writeWhole(fileFor(key), JSON.stringify(value, null, 2))),
    remove: (key) => oneAtATime(writes, fileFor(key), () => fs.rm(fileFor(key), { force: true })),
    update: (key, change) => oneAtATime(updates, fileFor(key), async () => change(await read(key))),
  };
}

/** The fields of a parsed JSON object, or null when the value is anything else. */
export function jsonFields(raw: unknown): Readonly<Record<string, unknown>> | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...raw } : null;
}

/** The fields of a request's JSON body. 400 when the body is not an object. */
export function readBody(body: unknown): Readonly<Record<string, unknown>> {
  const fields = jsonFields(body);
  if (!fields) {
    throw httpError('Invalid JSON body', 400);
  }
  return fields;
}

// Read once at startup - callers pass their own import.meta.url so the
// asset resolves relative to the calling module regardless of who imports it.
export function loadJsonAsset<T>(importMetaUrl: string, filename: string): T {
  const dir = path.dirname(fileURLToPath(importMetaUrl));
  return JSON.parse(readFileSync(path.join(dir, filename), 'utf8')) as T;
}
