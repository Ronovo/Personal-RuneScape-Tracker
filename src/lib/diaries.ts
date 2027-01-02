// Achievement diary tier completion comes from the Ronovo's Sync Tool plugin sync,
// not Jagex - the plugin reads tier-complete varbits when the user syncs.

import { httpError } from './errors.js';
import { isNonEmptyString } from './syncedSection.js';
import type { Section } from './syncedSection.js';
import { titleCaseSlug } from './text.js';
import { DIARY_TIERS } from '../shared/api.js';
import type {
  DiaryAreaProgress, DiaryProgressData, DiarySummary, DiaryTier, DiaryTierProgress
} from '../shared/api.js';

export interface DiaryProgress {
  area: string;
  tier: DiaryTier;
  complete: boolean;
}

function parseAchievementDiary(value: unknown): DiaryProgress[] {
  if (!Array.isArray(value)) {
    throw httpError('Invalid achievementDiary', 400);
  }

  return value.map((entry): DiaryProgress => {
    if (!entry || typeof entry !== 'object') {
      throw httpError('Invalid achievementDiary entry', 400);
    }

    const diary = entry as Record<string, unknown>;
    if (!isNonEmptyString(diary.area)) {
      throw httpError('Invalid achievementDiary area', 400);
    }
    if (!DIARY_TIERS.includes(diary.tier as DiaryTier)) {
      throw httpError('Invalid achievementDiary tier', 400);
    }
    if (typeof diary.complete !== 'boolean') {
      throw httpError('Invalid achievementDiary complete flag', 400);
    }

    return {
      area: diary.area.trim(),
      tier: diary.tier as DiaryTier,
      complete: diary.complete,
    };
  });
}

const AREA_DISPLAY_NAMES: Record<string, string> = {
  LUMBRIDGE_DRAYNOR: 'Lumbridge & Draynor',
  KOUREND_KEBOS: 'Kourend & Kebos',
  WESTERN_PROVINCES: 'Western Provinces',
};

function displayAreaName(area: string): string {
  return AREA_DISPLAY_NAMES[area] ?? titleCaseSlug(area, '_');
}

function tierSort(a: DiaryTier, b: DiaryTier): number {
  return DIARY_TIERS.indexOf(a) - DIARY_TIERS.indexOf(b);
}

export function groupDiaries(entries: DiaryProgress[]): DiaryAreaProgress[] {
  const byArea = new Map<string, DiaryTierProgress[]>();
  for (const entry of entries) {
    const tiers = byArea.get(entry.area) ?? [];
    tiers.push({ tier: entry.tier, complete: entry.complete });
    byArea.set(entry.area, tiers);
  }

  return [...byArea.entries()]
    .map(([area, tiers]): DiaryAreaProgress => {
      const sorted = [...tiers].sort((x, y) => tierSort(x.tier, y.tier));
      return {
        area,
        name: displayAreaName(area),
        tiers: sorted,
        complete: sorted.filter((t) => t.complete).length,
        total: sorted.length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function summarizeDiaries(areas: DiaryAreaProgress[]): DiarySummary {
  return {
    complete: areas.reduce((sum, a) => sum + a.complete, 0),
    total: areas.reduce((sum, a) => sum + a.total, 0),
  };
}

export const diariesSection: Section<Array<DiaryProgress>, DiaryProgressData> = {
  parse: parseAchievementDiary,
  notSynced: 'No synced achievement diary data for this player.',
  syncPath: '/api/sync/diaries',
  readPath: '/api/diaries/:username',
  view(achievementDiary, { username, syncedAt }) {
    const areas = groupDiaries(achievementDiary);
    return { username, syncedAt, summary: summarizeDiaries(areas), areas };
  },
};
