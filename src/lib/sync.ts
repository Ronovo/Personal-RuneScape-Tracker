import { httpError } from './errors.js';
import { jsonFields, openStore, readBody } from './jsonStore.js';
import type { JsonStore } from './jsonStore.js';
import type { PlayerAccess } from './playerAccess.js';
import { SECTION_KEYS, SECTIONS } from './sections.js';
import type { SyncedData, SyncSection } from './sections.js';
import { storageKey } from './storageKey.js';
import { isNonEmptyString } from './syncedSection.js';
import type { SyncedHeader } from './syncedSection.js';

export type SyncStore = JsonStore<SyncedData>;

function setSection<K extends SyncSection>(target: SyncedData, key: K, value: SyncedData[K]): void {
  target[key] = value;
}

function mergeSection<T>(sent: T, stored: T): T {
  if (sent === undefined) {
    return stored;
  }
  // A list arriving empty leaves a stored list that is not empty alone, so a plugin whose own store was wiped
  // cannot erase the history kept here.
  if (Array.isArray(sent) && sent.length === 0 && Array.isArray(stored) && stored.length > 0) {
    return stored;
  }
  return sent;
}

/** Parses username/syncedAt plus the given sections; rejects any other section key. */
export function parsePayload(
  payload: Readonly<Record<string, unknown>>, sections: ReadonlyArray<SyncSection> = SECTION_KEYS,
): SyncedData {
  if (!isNonEmptyString(payload.username)) {
    throw httpError('Missing or invalid username', 400);
  }

  const parsed: SyncedData = {
    username: storageKey(payload.username),
    syncedAt: typeof payload.syncedAt === 'string' ? payload.syncedAt : '',
  };
  for (const key of SECTION_KEYS) {
    if (payload[key] === undefined) {
      continue;
    }
    if (!sections.includes(key)) {
      throw httpError(`Unexpected field: ${key}`, 400);
    }
    setSection(parsed, key, SECTIONS[key].parse(payload[key]));
  }
  return parsed;
}

/**
 * A sync carries only what the plugin was asked to send, e.g. a quests-only click. A section it left out keeps
 * what is stored, and a section never sent nor stored stays absent.
 */
function mergeIntoStored(payload: SyncedData, stored: SyncedData | null): SyncedData {
  const merged: SyncedData = {
    username: payload.username,
    syncedAt: payload.syncedAt || stored?.syncedAt || '',
  };
  for (const key of SECTION_KEYS) {
    setSection(merged, key, mergeSection(payload[key], stored?.[key]));
  }
  return merged;
}

/**
 * A stored file, read leniently: a section that no longer parses (say RuneLite added a quest state) is
 * dropped with a warning instead of failing every read and every later sync for that player.
 */
function parseStored(raw: unknown, rsn: string): SyncedData {
  const fields = jsonFields(raw) ?? {};
  const stored: SyncedData = {
    username: rsn,
    syncedAt: typeof fields.syncedAt === 'string' ? fields.syncedAt : '',
  };
  for (const key of SECTION_KEYS) {
    if (fields[key] === undefined) {
      continue;
    }
    try {
      setSection(stored, key, SECTIONS[key].parse(fields[key]));
    } catch (error) {
      /* c8 ignore next - the section parsers only throw Errors */
      console.warn(`[sync] dropped ${rsn}'s stored ${key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return stored;
}

export function openSyncStore(dir: string): SyncStore {
  return openStore(dir, parseStored);
}

/**
 * Checks the token, reads the body's sections, then, if the caller may sync as that player, merges what was
 * sent into what is stored. Two syncs for one player take turns, so neither loses the other's sections.
 */
export async function acceptSync(
  store: SyncStore,
  access: PlayerAccess,
  token: string | undefined,
  body: unknown,
  sections: ReadonlyArray<SyncSection> = SECTION_KEYS,
): Promise<SyncedData> {
  const caller = await access.identify(token);
  const fields = readBody(body);
  const payload = parsePayload(fields, sections);
  const accountHash = typeof fields.accountHash === 'string' ? fields.accountHash : undefined;
  return access.syncAs(caller, payload.username, accountHash, () => store.update(payload.username, async (stored) => {
    const merged = mergeIntoStored(payload, stored);
    await store.write(payload.username, merged);
    return merged;
  }));
}

/** A player's section as its tab shows it. A section that was synced empty is shown empty; 404 only if it never was. */
export async function readSection<K extends SyncSection>(store: SyncStore, key: K, rsn: string): Promise<SyncedHeader> {
  const stored = await store.read(storageKey(rsn));
  const section = stored?.[key];
  if (stored === null || section === undefined) {
    throw httpError(SECTIONS[key].notSynced, 404);
  }
  return SECTIONS[key].view(section, stored);
}
