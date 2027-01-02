// Quest progress comes from the Ronovo's Sync Tool plugin sync, not Jagex - the
// hiscores expose a quest-point total but never which quests are done. The
// plugin reads every RuneLite Quest state when the user clicks Sync (never
// automatically, e.g. not on login) and posts it with the rest of its
// snapshot, so this just re-serves what's already on disk, decorated with
// the wiki metadata the plugin can't send (see questmeta.ts).

import { lookupQuestMeta } from './questmeta.js';
import { httpError } from './errors.js';
import { isNonEmptyString } from './syncedSection.js';
import type { Section } from './syncedSection.js';
import { QUEST_STATES } from '../shared/api.js';
import type { QuestProgressData, QuestState, QuestSummary, QuestWithMeta } from '../shared/api.js';

export interface QuestProgress {
  id: number;
  name: string;
  state: QuestState;
}

// RuneLite's Quest enum has carried placeholder entries in the past; they'd
// only ever render as noise on the quests tab.
function isRealQuest(quest: QuestProgress): boolean {
  return quest.id >= 0 && !quest.name.startsWith('Fake');
}

function parseQuests(value: unknown): QuestProgress[] {
  if (!Array.isArray(value)) {
    throw httpError('Invalid quests', 400);
  }

  return value
    .map((entry): QuestProgress => {
      if (!entry || typeof entry !== 'object') {
        throw httpError('Invalid quests entry', 400);
      }

      const quest = entry as Record<string, unknown>;
      if (typeof quest.id !== 'number' || !Number.isFinite(quest.id)) {
        throw httpError('Invalid quest id', 400);
      }
      if (!isNonEmptyString(quest.name)) {
        throw httpError('Invalid quest name', 400);
      }
      if (!QUEST_STATES.includes(quest.state as QuestState)) {
        throw httpError('Invalid quest state', 400);
      }

      return { id: quest.id, name: quest.name.trim(), state: quest.state as QuestState };
    })
    .filter(isRealQuest);
}


// A quest the wiki hasn't been scraped for yet is almost certainly a new
// members quest, and treating it as one keeps it visible under the default
// filters rather than vanishing from every view.
export function withMeta(quest: QuestProgress): QuestWithMeta {
  const meta = lookupQuestMeta(quest.name);
  return { ...quest, kind: meta?.kind ?? 'quest', members: meta?.members ?? true };
}

export function summarize(quests: QuestWithMeta[]): QuestSummary {
  const summary: QuestSummary = {
    complete: 0,
    inProgress: 0,
    notStarted: 0,
    miniquests: 0,
    freeToPlay: 0,
  };

  for (const quest of quests) {
    if (quest.state === 'FINISHED') summary.complete++;
    else if (quest.state === 'IN_PROGRESS') summary.inProgress++;
    else summary.notStarted++;
    if (quest.kind === 'miniquest') summary.miniquests++;
    if (!quest.members) summary.freeToPlay++;
  }

  return summary;
}

export const questsSection: Section<Array<QuestProgress>, QuestProgressData> = {
  parse: parseQuests,
  notSynced: 'No synced quest data for this player.',
  syncPath: '/api/sync/quests',
  readPath: '/api/quests/:username',
  view(questsRaw, { username, syncedAt }) {
    const quests = [...questsRaw]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(withMeta);
    return { username, syncedAt, summary: summarize(quests), quests };
  },
};
