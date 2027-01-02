import { fmt, escapeHtml, syncHelpHtml, fmtSyncedAt, el } from '../format.js';
import type { DiaryProgressData, DiaryTier } from '../../shared/api.js';
import { loadSyncedTab, syncedEmptyText } from '../syncedTab.js';
import { pillClass } from './context.js';
import type { CharacterTabContext } from './context.js';

const TIER_LABELS: Record<DiaryTier, string> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
  ELITE: 'Elite',
};

const DIARY_SYNC_HELP_HTML = syncHelpHtml(
  '<strong>No synced achievement diary data found for this name.</strong> Diary tier completion comes from the Ronovo&apos;s Sync Tool RuneLite plugin:',
  'Sync Achievement Diary');

export interface DiariesTabRefs {
  syncHelpEl: HTMLElement;
  resultEl: HTMLElement;
  areasEl: HTMLElement;
}

let syncHelpEl: HTMLElement;
let resultEl: HTMLElement;
let diaryAreasEl: HTMLElement;

function renderDiaries(data: DiaryProgressData): void {
  el('diariesComplete').textContent = fmt(data.summary.complete);
  el('diariesTotal').textContent = fmt(data.summary.total);
  el('diariesLastSynced').textContent = fmtSyncedAt(data.syncedAt);

  if (!data.areas.length) {
    diaryAreasEl.innerHTML = `<p class="status">${syncedEmptyText('achievement diaries')}</p>`;
    return;
  }

  diaryAreasEl.innerHTML = data.areas.map((area) => {
    const isKaramjaPartial = area.area === 'KARAMJA' && area.total < 4;
    const tiers = area.tiers.map((tier) => {
      const cls = pillClass(tier.complete ? 1 : 0, 1);
      return `<span class="${cls}">${TIER_LABELS[tier.tier]}</span>`;
    }).join('');
    const karamjaNote = isKaramjaPartial
      ? '<p class="status">Easy, Medium, and Hard are not available as tier-complete flags for Karamja.</p>'
      : '';
    return `
      <article class="diary-card">
        <h3>${escapeHtml(area.name)}</h3>
        <div class="diary-tiers">${tiers}</div>
        <span class="diary-count">${area.complete}/${area.total} tiers complete</span>
        ${karamjaNote}
      </article>`;
  }).join('');
}

export function initDiariesTab(refs: DiariesTabRefs): void {
  syncHelpEl = refs.syncHelpEl;
  syncHelpEl.innerHTML = DIARY_SYNC_HELP_HTML;
  resultEl = refs.resultEl;
  diaryAreasEl = refs.areasEl;
}

export function loadDiaries(username: string, ctx: CharacterTabContext): Promise<void> {
  return loadSyncedTab<DiaryProgressData>({
    url: `/api/diaries/${encodeURIComponent(username)}`,
    ...ctx,
    resultEl,
    syncHelpEl,
    errorText: 'Failed to load achievement diaries',
    render: renderDiaries,
  });
}
