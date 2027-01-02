export type CharacterTabContext = {
  statusEl: HTMLElement;
  /** False once a newer search has started, so this one's late response is dropped. */
  isCurrent: () => boolean;
};

/** The pill class for a count of done out of total: 'complete', 'started' or nothing. */
export function progressClass(done: number, total: number): string {
  if (total > 0 && done >= total) return 'complete';
  return done > 0 ? 'started' : '';
}

/** A progress pill's whole class list. */
export function pillClass(done: number, total: number): string {
  const progress = progressClass(done, total);
  return progress ? `cl-pill ${progress}` : 'cl-pill';
}
