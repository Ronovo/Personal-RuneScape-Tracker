// Character hiscores page. Username box is pre-filled from session when set.
// Skills/bosses/minigames come from Jagex; Quests, Diaries, Combat
// Achievements, and Collection Log come from the RuneLite plugin sync.

import { fmt, onEnterOrClick, latestRequest, el } from './format.js';
import { loadPageData } from './pageLoad.js';
import { followPlayingAs } from './session.js';
import './chrome.js';
import type { HiscoresData } from '../shared/api.js';
import { renderSkills, renderScored } from './character/hiscores.js';
import { initQuestsTab, loadQuests } from './character/quests.js';
import { initDiariesTab, loadDiaries } from './character/diaries.js';
import { initCombatAchievementsTab, loadCombatAchievements } from './character/combatAchievements.js';
import { initCollectionLogTab, loadCollectionLog } from './character/collectionLog.js';

const usernameInput = el<HTMLInputElement>('username');
const searchBtn = el('searchBtn');
const statusEl = el('status');
const resultEl = el('result');

followPlayingAs(usernameInput);

initQuestsTab({
  syncHelpEl: el('questSyncHelp'),
  resultEl: el('questResult'),
  filterTabsEl: el('questFilterTabs'),
  stateFiltersEl: el('questStateFilters'),
  typeFiltersEl: el('questTypeFilters'),
  memberFiltersEl: el('questMemberFilters'),
  listEl: el('questList'),
});

initDiariesTab({
  syncHelpEl: el('diarySyncHelp'),
  resultEl: el('diaryResult'),
  areasEl: el('diaryAreas'),
});

initCombatAchievementsTab({
  syncHelpEl: el('caSyncHelp'),
  resultEl: el('caResult'),
  groupToggleEl: el<HTMLButtonElement>('caGroupToggle'),
  groupPanelEl: el('caGroupPanel'),
  groupPillsEl: el('caGroupPills'),
  completionFiltersEl: el('caCompletionFilters'),
  taskListEl: el('caTaskList'),
});

initCollectionLogTab({
  syncHelpEl: el('clSyncHelp'),
  resultEl: el('clResult'),
  groupTabsEl: el('groupTabs'),
  groupsEl: el('groups'),
  gridTitleEl: el('gridTitle'),
  itemGridEl: el('itemGrid'),
});

function activateTab(tab: string): void {
  document.querySelectorAll<HTMLButtonElement>('#mainTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll<HTMLElement>('.tab-panel').forEach((p) => (p.hidden = p.id !== `tab-${tab}`));
}

document.querySelectorAll<HTMLButtonElement>('#mainTabs button').forEach((btn) => {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab!));
});

const startSearch = latestRequest();

async function search(): Promise<void> {
  const username = usernameInput.value.trim();
  if (!username) return;
  const tabCtx = { statusEl, isCurrent: startSearch() };
  resultEl.hidden = true;

  const drawn = await loadPageData<HiscoresData>({
    ...tabCtx,
    url: `/api/hiscores/${encodeURIComponent(username)}`,
    loadingText: 'Loading...',
    errorText: 'Lookup failed',
    render: (data) => {
      el('combatLevel').textContent = String(data.combatLevel);
      el('totalLevel').textContent = fmt(data.totalLevel);
      el('totalXp').textContent = fmt(data.totalXp);

      el('tab-skills').innerHTML = renderSkills(data.skills);
      el('tab-bosses').innerHTML = renderScored(data.bosses, 'Boss');
      el('tab-minigames').innerHTML = renderScored(data.minigames, 'Minigame');
      el('tab-clues').innerHTML = renderScored(data.others, 'Activity');

      resultEl.hidden = false;
    },
  });
  if (!drawn) return;

  await Promise.all([
    loadQuests(username, tabCtx),
    loadDiaries(username, tabCtx),
    loadCombatAchievements(username, tabCtx),
    loadCollectionLog(username, tabCtx),
  ]);
}

onEnterOrClick(usernameInput, searchBtn, () => void search());
