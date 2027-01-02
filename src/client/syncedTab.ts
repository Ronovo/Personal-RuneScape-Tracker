// A tab of plugin-synced data, on the Character page or the Leagues page.

import { ApiError } from './http.js';
import { fetchCurrent, showLoadError } from './pageLoad.js';
import type { PageLoad } from './pageLoad.js';

export interface SyncedTab<T> extends Omit<PageLoad<T>, 'loadingText'> {
  /**
   * For a tab whose status line is its own: shown until the answer arrives, then cleared. The Character tabs
   * share one line, so they leave it out and write to the line only when they fail.
   */
  loadingText?: string;
  /** Hidden while loading, shown when the section is drawn. */
  resultEl: HTMLElement;
  /** Holds the plugin's setup steps, and is shown instead when the player has never synced this section. */
  syncHelpEl: HTMLElement;
}

/**
 * A synced tab loads like any page, with one rule of its own: a 404 means the player has never synced this
 * section, so the tab shows the plugin's setup steps instead of an error.
 */
export async function loadSyncedTab<T>(tab: SyncedTab<T>): Promise<void> {
  const { url, statusEl, isCurrent, errorText, loadingText, render, resultEl, syncHelpEl } = tab;
  syncHelpEl.hidden = true;
  resultEl.hidden = true;
  if (loadingText !== undefined) {
    statusEl.textContent = loadingText;
    statusEl.classList.remove('error');
  }

  const fetched = await fetchCurrent<T>(url, isCurrent, errorText);
  if (!fetched) {
    return;
  }
  if (loadingText !== undefined) {
    statusEl.textContent = '';
  }
  if ('data' in fetched) {
    render(fetched.data);
    resultEl.hidden = false;
  } else if (fetched.error instanceof ApiError && fetched.error.status === 404) {
    syncHelpEl.hidden = false;
  } else {
    showLoadError(statusEl, fetched.error, errorText);
  }
}

/** What a tab's list says for a section that was synced with nothing in it, so it does not read as a filter hiding rows. */
export function syncedEmptyText(what: string): string {
  return `Synced, with no ${what}.`;
}
