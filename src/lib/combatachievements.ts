// Combat achievement progress comes from the Ronovo's Sync Tool plugin sync - the
// plugin reads CA task varbits and total points when the user syncs.

import { lookupCombatAchievementMeta } from './combatachievementmeta.js';
import { titleCaseSlug } from './text.js';
import { httpError } from './errors.js';
import { isNonEmptyString } from './syncedSection.js';
import type { Section } from './syncedSection.js';
import { loadJsonAsset } from './jsonStore.js';
import type {
  CombatAchievementData, CombatAchievementGroup, CombatAchievementSummary,
  CombatAchievementTaskView
} from '../shared/api.js';

// The words a combat achievement slug can end in before its index; shared with the metadata scraper.
const TYPE_TOKENS = new Set(loadJsonAsset<string[]>(import.meta.url, 'combat-achievement-types.json'));

export interface CombatAchievementTask {
  task: string;
  complete: boolean;
}

export interface CombatAchievementSnapshot {
  points: number;
  tasks: CombatAchievementTask[];
}

function parseCombatAchievements(value: unknown): CombatAchievementSnapshot {
  if (!value || typeof value !== 'object') {
    throw httpError('Invalid combatAchievements', 400);
  }

  const snapshot = value as Record<string, unknown>;
  if (typeof snapshot.points !== 'number' || !Number.isFinite(snapshot.points)) {
    throw httpError('Invalid combatAchievements points', 400);
  }
  if (!Array.isArray(snapshot.tasks)) {
    throw httpError('Invalid combatAchievements tasks', 400);
  }

  const tasks = snapshot.tasks.map((entry): CombatAchievementTask => {
    if (!entry || typeof entry !== 'object') {
      throw httpError('Invalid combatAchievements task entry', 400);
    }

    const task = entry as Record<string, unknown>;
    if (!isNonEmptyString(task.task)) {
      throw httpError('Invalid combatAchievements task id', 400);
    }
    if (typeof task.complete !== 'boolean') {
      throw httpError('Invalid combatAchievements task complete flag', 400);
    }

    return { task: task.task.trim(), complete: task.complete };
  });

  return { points: snapshot.points, tasks };
}

function taskGroupKey(task: string): string {
  const idx = task.indexOf('_');
  /* c8 ignore next - only slugs from the wiki metadata reach here, and every one has an underscore */
  return idx > 0 ? task.slice(0, idx) : task;
}

// Keep in sync with TYPE_RE in scripts/scrape-combat-achievement-metadata.mjs,
// which uses the same token list to build the metadata this falls back from.
function parseTaskPrefix(task: string): string | null {
  const parts = task.split('_');
  const index = Number(parts.at(-1));
  const typeToken = parts.at(-2);
  if (!Number.isInteger(index) || index < 1 || !typeToken) return null;
  if (!TYPE_TOKENS.has(typeToken.toUpperCase())) {
    return null;
  }
  return parts.slice(0, -2).join('_');
}

export function withTaskView(task: CombatAchievementTask): CombatAchievementTaskView {
  const meta = lookupCombatAchievementMeta(task.task);
  if (meta) {
    return {
      task: task.task,
      name: meta.name,
      group: meta.monster,
      groupKey: taskGroupKey(task.task),
      tier: meta.tier,
      type: meta.type,
      complete: task.complete,
    };
  }

  const prefix = parseTaskPrefix(task.task);
  const key = prefix ?? task.task;
  return {
    task: task.task,
    name: titleCaseSlug(task.task, '_'),
    group: titleCaseSlug(key, '_'),
    groupKey: key,
    complete: task.complete,
  };
}

export function summarizeCombatAchievements(tasks: CombatAchievementTaskView[], points: number): CombatAchievementSummary {
  return {
    points,
    complete: tasks.filter((t) => t.complete).length,
    total: tasks.length,
  };
}

function buildGroups(tasks: CombatAchievementTaskView[]): CombatAchievementGroup[] {
  const byKey = new Map<string, CombatAchievementGroup>();
  for (const task of tasks) {
    const existing = byKey.get(task.groupKey);
    if (existing) {
      existing.total++;
      if (task.complete) existing.complete++;
      continue;
    }
    byKey.set(task.groupKey, {
      key: task.groupKey,
      name: task.group,
      complete: task.complete ? 1 : 0,
      total: 1,
    });
  }

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const combatAchievementsSection: Section<CombatAchievementSnapshot, CombatAchievementData> = {
  parse: parseCombatAchievements,
  notSynced: 'No synced combat achievement data for this player.',
  syncPath: '/api/sync/combatachievements',
  readPath: '/api/combatachievements/:username',
  view(snapshot, { username, syncedAt }) {
    const tasks = [...snapshot.tasks]
      .map(withTaskView)
      /* c8 ignore next - no two tasks share a boss and a name, so the slug never decides the order */
      .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name) || a.task.localeCompare(b.task));
    return { username, syncedAt, summary: summarizeCombatAchievements(tasks, snapshot.points), groups: buildGroups(tasks), tasks };
  },
};
