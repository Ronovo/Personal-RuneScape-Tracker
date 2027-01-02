import { collectionLogSection } from './collectionlog.js';
import type { CollectionLogSnapshot } from './collectionlog.js';
import { combatAchievementsSection } from './combatachievements.js';
import type { CombatAchievementSnapshot } from './combatachievements.js';
import { diariesSection } from './diaries.js';
import type { DiaryProgress } from './diaries.js';
import { leagueTasksSection } from './leaguetasks.js';
import type { CompletedTaskRecord } from './leaguetasks.js';
import { questsSection } from './quests.js';
import type { QuestProgress } from './quests.js';
import type { Section, SyncedHeader } from './syncedSection.js';

// One file per player holds every section the plugin can send. Sections are
// optional because each sync only carries what the client could read at the
// time (collection log needs the in-game interface open).
export interface SyncedData extends SyncedHeader {
  completedTasks?: Array<CompletedTaskRecord>;
  quests?: Array<QuestProgress>;
  collectionLog?: CollectionLogSnapshot;
  achievementDiary?: Array<DiaryProgress>;
  combatAchievements?: CombatAchievementSnapshot;
}

/** The field a section is sent and stored under. */
export type SyncSection = Exclude<keyof SyncedData, keyof SyncedHeader>;

export const SECTIONS: { [K in SyncSection]: Section<NonNullable<SyncedData[K]>> } = {
  completedTasks: leagueTasksSection,
  quests: questsSection,
  collectionLog: collectionLogSection,
  achievementDiary: diariesSection,
  combatAchievements: combatAchievementsSection,
};

export const SECTION_KEYS = Object.keys(SECTIONS) as Array<SyncSection>;
