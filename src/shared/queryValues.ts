// Reading the values of a query. A request's query string arrives as strings, arrays of strings or nested
// objects, and a page's form holds text, so nothing here trusts what it is given.

import { MEMBERS_FILTERS } from './types.js';
import type { MembersFilter, SortDir } from './types.js';

export type RawQuery = Readonly<Record<string, unknown>>;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

// NaN should fall back rather than leak into filters.
export function num<T>(value: unknown, fallback: T): number | T {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Same as num(), but treats an omitted or empty-string value as "not
// provided" too, instead of coercing '' to 0 - the distinction matters for
// callers who need to tell "absent" from "explicit 0".
export function numOrFallback<T>(value: unknown, fallback: T): number | T {
  return value === undefined || value === '' ? fallback : num(value, fallback);
}

export function whitelisted<T>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}

// Only a plain string is a value here; String()-ing an array or an object
// yields a joined list or '[object Object]', which then gets searched for or
// parsed as if the caller meant it.
export function queryString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function membersFilter(value: unknown): MembersFilter {
  return whitelisted(value, MEMBERS_FILTERS, 'all');
}

export function sortDir(value: unknown, fallback: SortDir): SortDir {
  return value === 'asc' || value === 'desc' ? value : fallback;
}
