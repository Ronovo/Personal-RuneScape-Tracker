// Collection log contents aren't exposed by any official Jagex API - the
// OSRS hiscores only give a single aggregate "Collections Logged" count.
// This reads the snapshot the Ronovo's Sync Tool RuneLite plugin uploads
// (POST /api/sync/collectionlog or /api/sync/leagues), captured while the
// in-game interface is open.

import { httpError } from './errors.js';
import { isNonEmptyString } from './syncedSection.js';
import type { Section } from './syncedSection.js';
import { loadJsonAsset } from './jsonStore.js';
import { wikiImageUrl } from './http.js';
import type {
  CollectionCategory, CollectionGroup, CollectionLogData
} from '../shared/api.js';

// Obtained slots carry count 1: the plugin dump lists unique items, not stack size.
export interface CollectionLogItem {
  id: number;
  name: string;
  count: number;
}

export interface CollectionLogCategory {
  key: string;
  name: string;
  items: CollectionLogItem[];
}

export interface CollectionLogGroup {
  group: string;
  categories: CollectionLogCategory[];
}

export interface CollectionLogSnapshot {
  itemsObtained: number;
  itemsAvailable: number;
  groups: CollectionLogGroup[];
}

function parseCollectionLogItems(value: unknown): CollectionLogItem[] {
  if (!Array.isArray(value)) {
    throw httpError('Invalid collectionLog items', 400);
  }

  return value.map((entry): CollectionLogItem => {
    if (!entry || typeof entry !== 'object') {
      throw httpError('Invalid collectionLog item', 400);
    }

    const item = entry as Record<string, unknown>;
    if (typeof item.id !== 'number' || !Number.isFinite(item.id)) {
      throw httpError('Invalid collectionLog item id', 400);
    }
    if (!isNonEmptyString(item.name)) {
      throw httpError('Invalid collectionLog item name', 400);
    }
    if (typeof item.count !== 'number' || !Number.isFinite(item.count)) {
      throw httpError('Invalid collectionLog item count', 400);
    }

    return { id: item.id, name: item.name.trim(), count: item.count };
  });
}

function parseCollectionLog(value: unknown): CollectionLogSnapshot {
  if (!value || typeof value !== 'object') {
    throw httpError('Invalid collectionLog', 400);
  }

  const snapshot = value as Record<string, unknown>;
  if (!Array.isArray(snapshot.groups)) {
    throw httpError('Invalid collectionLog groups', 400);
  }

  const groups = snapshot.groups.map((entry): CollectionLogGroup => {
    if (!entry || typeof entry !== 'object') {
      throw httpError('Invalid collectionLog group', 400);
    }

    const group = entry as Record<string, unknown>;
    if (!isNonEmptyString(group.group)) {
      throw httpError('Invalid collectionLog group name', 400);
    }
    if (!Array.isArray(group.categories)) {
      throw httpError('Invalid collectionLog categories', 400);
    }

    return {
      group: group.group.trim(),
      categories: group.categories.map((categoryEntry): CollectionLogCategory => {
        if (!categoryEntry || typeof categoryEntry !== 'object') {
          throw httpError('Invalid collectionLog category', 400);
        }

        const category = categoryEntry as Record<string, unknown>;
        if (!isNonEmptyString(category.key) || !isNonEmptyString(category.name)) {
          throw httpError('Invalid collectionLog category name', 400);
        }

        return {
          key: category.key.trim(),
          name: category.name.trim(),
          items: parseCollectionLogItems(category.items),
        };
      }),
    };
  });

  const items = groups.flatMap((g) => g.categories.flatMap((c) => c.items));
  return {
    itemsObtained:
      typeof snapshot.itemsObtained === 'number'
        ? snapshot.itemsObtained
        : items.filter((i) => i.count > 0).length,
    itemsAvailable: typeof snapshot.itemsAvailable === 'number' ? snapshot.itemsAvailable : items.length,
    groups,
  };
}

interface ImageNameConversion {
  auto: Record<string, string>;
  manual: Record<string, string>;
}

// Overrides for items whose real wiki filename can't be derived from the
// item name by a simple rule. "auto" was resolved automatically (custom
// casing, or stack/charge items with no bare filename); "manual" is filled
// in by hand as broken icons are found, so it is checked first - a hand-added
// entry exists precisely to correct a wrong automatic one. Either map may
// still be missing an item, which falls through to the raw name like normal.
const { auto: AUTO_NAME_CONVERSION, manual: MANUAL_NAME_CONVERSION } = loadJsonAsset<{
  image_name_conversion: ImageNameConversion;
}>(import.meta.url, 'image_name_conversion.json').image_name_conversion;

function iconUrl(itemName: string): string {
  return wikiImageUrl(`${MANUAL_NAME_CONVERSION[itemName] || AUTO_NAME_CONVERSION[itemName] || itemName}.png`);
}

export const collectionLogSection: Section<CollectionLogSnapshot, CollectionLogData> = {
  parse: parseCollectionLog,
  notSynced: 'No synced collection log found for this player.',
  syncPath: '/api/sync/collectionlog',
  readPath: '/api/collectionlog/:username',
  view(snapshot, { username, syncedAt }) {
    const groups: CollectionGroup[] = snapshot.groups.map((group) => ({
      group: group.group,
      categories: group.categories.map((category): CollectionCategory => {
        const items = category.items.map((item) => ({
          name: item.name,
          count: item.count,
          icon: iconUrl(item.name)
        }));
        return {
          key: category.key,
          name: category.name,
          obtained: items.filter((i) => i.count > 0).length,
          total: items.length,
          items
        };
      })
    }));

    const categories = groups.flatMap((g) => g.categories);
    return {
      username,
      syncedAt,
      // Totals come from the plugin, which counts distinct item ids - a pet
      // listed on several pages is one item, matching the in-game total.
      itemsObtained: snapshot.itemsObtained,
      itemsAvailable: snapshot.itemsAvailable,
      categoriesFinished: categories.filter((c) => c.total > 0 && c.obtained >= c.total).length,
      categoriesAvailable: categories.length,
      groups,
    };
  },
};
