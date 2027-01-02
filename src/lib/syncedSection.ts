/** What every player's synced file carries beside its sections. */
export interface SyncedHeader {
  username: string;
  syncedAt: string;
}

/**
 * One part of a player's synced data: how the plugin sends it, how it is kept, and how its tab gets it.
 * Stored is the shape it is sent and kept in, View the shape the page is given.
 */
export interface Section<Stored, View extends SyncedHeader = SyncedHeader> {
  /** Reads the section from a sync body or a stored file, and throws a 400 for anything else. */
  parse: (value: unknown) => Stored;
  /** The 404 text for a player who never synced this section. */
  notSynced: string;
  view: (section: Stored, file: SyncedHeader) => View;
  /** Where the plugin posts this section alone. */
  syncPath: string;
  /** Where the page reads it. Has a :username parameter. */
  readPath: string;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
