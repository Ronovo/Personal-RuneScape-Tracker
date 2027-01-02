// Leagues task completions are made in the Leagues Tasks plugin and sent by
// the same Ronovo's Sync Tool sync as quests - this re-serves what's already
// on disk, decorated with the region/difficulty/activity type classification
// the plugin can't send per-task (see leaguetaskmeta.ts) plus the canonical
// filter option lists the Tasks page filter UI uses.

import { lookupTaskMeta, TASK_REGIONS, TASK_DIFFICULTIES, TASK_ACTIVITY_TYPES } from './leaguetaskmeta.js';
import { httpError } from './errors.js';
import { isNonEmptyString } from './syncedSection.js';
import type { Section } from './syncedSection.js';
import { capitalize, titleCaseSlug } from './text.js';
import { UNKNOWN_LABEL as UNKNOWN } from '../shared/api.js';
import type { CompletedTaskWithMeta, LeaguesTasksData } from '../shared/api.js';

export interface CompletedTaskRecord {
  taskId: string;
  completedAt: string;
  source?: 'MANUAL' | 'AUTO';
}

function parseCompletedTasks(value: unknown): CompletedTaskRecord[] {
  if (!Array.isArray(value)) {
    throw httpError('Invalid completedTasks', 400);
  }
  return value.map((entry): CompletedTaskRecord => {
    const record = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if (!isNonEmptyString(record.taskId) || typeof record.completedAt !== 'string'
      || (record.source !== undefined && record.source !== 'MANUAL' && record.source !== 'AUTO')) {
      throw httpError('Invalid completedTasks entry', 400);
    }
    return {
      taskId: record.taskId.trim(),
      completedAt: record.completedAt,
      ...(record.source ? { source: record.source } : {}),
    };
  });
}

export function withMeta(task: CompletedTaskRecord): CompletedTaskWithMeta {
  const meta = lookupTaskMeta(task.taskId);
  return {
    ...task,
    // Keeps the row readable instead of showing a raw slug when the plugin
    // has renamed or pruned a task since the last metadata import.
    name: meta?.name ?? titleCaseSlug(task.taskId, '-'),
    region: meta?.region ?? UNKNOWN,
    difficulty: meta ? capitalize(meta.difficulty) : UNKNOWN,
    activityType: meta?.activityType ?? UNKNOWN
  };
}

export const leagueTasksSection: Section<Array<CompletedTaskRecord>, LeaguesTasksData> = {
  parse: parseCompletedTasks,
  notSynced: 'No synced task data for this player.',
  syncPath: '/api/sync/tasks',
  readPath: '/api/leagues/:username',
  view(completedTasks, { username, syncedAt }) {
    return {
      username,
      syncedAt,
      completedTasks: completedTasks.map(withMeta),
      filters: {
        regions: [...TASK_REGIONS],
        difficulties: [...TASK_DIFFICULTIES],
        activityTypes: [...TASK_ACTIVITY_TYPES],
      },
    };
  },
};
