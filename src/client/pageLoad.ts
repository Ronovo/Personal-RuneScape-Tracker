// The one way a page loads data from this app's API and draws it.

import { errorMessage } from './format.js';
import { fetchJson } from './http.js';

export interface PageLoad<T> {
  url: string;
  statusEl: HTMLElement;
  /** False once a newer load has started, so this one's late answer is dropped. */
  isCurrent: () => boolean;
  /** What the status line says when the load fails and the server gave no reason. */
  errorText: string;
  /** Shown on the status line until the answer arrives, then cleared. */
  loadingText: string;
  render: (data: T) => void;
}

type Fetched<T> = { data: T } | { error: unknown };

/** The answer or the failure, or null when a newer load started before either arrived. */
export async function fetchCurrent<T>(url: string, isCurrent: () => boolean, errorText: string): Promise<Fetched<T> | null> {
  const fetched = await fetchJson<T>(url, undefined, errorText).then(
    (data): Fetched<T> => ({ data }),
    (error: unknown): Fetched<T> => ({ error }),
  );
  return isCurrent() ? fetched : null;
}

export function showLoadError(statusEl: HTMLElement, error: unknown, errorText: string): void {
  statusEl.textContent = errorMessage(error, errorText);
  statusEl.classList.add('error');
}

/** Resolves true when the data was drawn. */
export async function loadPageData<T>({ url, statusEl, isCurrent, errorText, loadingText, render }: PageLoad<T>): Promise<boolean> {
  statusEl.textContent = loadingText;
  statusEl.classList.remove('error');

  const fetched = await fetchCurrent<T>(url, isCurrent, errorText);
  if (!fetched) {
    return false;
  }
  statusEl.textContent = '';
  if ('error' in fetched) {
    showLoadError(statusEl, fetched.error, errorText);
    return false;
  }
  render(fetched.data);
  return true;
}
