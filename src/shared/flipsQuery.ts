import { membersFilter, num, numOrFallback, queryString, sortDir, whitelisted } from './queryValues.js';
import type { RawQuery } from './queryValues.js';
import { FLIP_SORTS } from './types.js';
import type { FlipSort, MembersFilter, SortDir } from './types.js';

const FLIP_PAGE_SIZES = [5, 10, 25, 50];

/** What the Flip Helper asks /api/ge/flips for. */
export interface FlipsQuery {
  minVolume: number;
  minPrice: number;
  /** Infinity for no cap. */
  maxPrice: number;
  /** After-tax profit per unit, not raw spread (unlike movers). */
  minMargin: number;
  minRoi: number;
  /** Current margin over this item's own average 24h margin. 0 for any. */
  minMarginVsAvg: number;
  /** Infinity for any age. */
  maxAgeMinutes: number;
  membersOnly: MembersFilter;
  bankroll: number | null;
  sort: FlipSort;
  sortDir: SortDir;
  page: number;
  pageSize: number;
  /** Only these items, whatever the filters say: a watchlist, or a link to one item. Empty for the filters. */
  ids: Array<number>;
  maxCapital: number | null;
  /** Part of an item name. Empty for any. */
  name: string;
}

/**
 * What a request gets for whatever it leaves out. The Flip Helper's own starting filters are its preset
 * table's, in src/client/flipPresets.ts.
 */
export const FLIPS_DEFAULTS: FlipsQuery = {
  minVolume: 0,
  minPrice: 0,
  maxPrice: Infinity,
  minMargin: 0,
  minRoi: 0,
  minMarginVsAvg: 0,
  maxAgeMinutes: Infinity,
  membersOnly: 'all',
  bankroll: null,
  sort: 'profitPerLimit',
  sortDir: 'desc',
  page: 1,
  pageSize: 50,
  ids: [],
  maxCapital: null,
  name: '',
};

/** The item ids in a comma-separated list. A part that is blank or not a whole number is left out. */
export function readIds(value: unknown): Array<number> {
  return queryString(value).split(',').flatMap((part) => {
    const id = Number(part);
    return part.trim() !== '' && Number.isInteger(id) ? [id] : [];
  });
}

/**
 * Reads a flips query from a request's query string, or from the text in the page's filter row. Whatever is
 * left out or not understood takes its default.
 */
export function readFlipsQuery(raw: RawQuery): FlipsQuery {
  return {
    minVolume: num(raw.minVolume, FLIPS_DEFAULTS.minVolume),
    minPrice: num(raw.minPrice, FLIPS_DEFAULTS.minPrice),
    maxPrice: numOrFallback(raw.maxPrice, FLIPS_DEFAULTS.maxPrice),
    minMargin: num(raw.minMargin, FLIPS_DEFAULTS.minMargin),
    minRoi: num(raw.minRoi, FLIPS_DEFAULTS.minRoi),
    minMarginVsAvg: num(raw.minMarginVsAvg, FLIPS_DEFAULTS.minMarginVsAvg),
    maxAgeMinutes: numOrFallback(raw.maxAgeMinutes, FLIPS_DEFAULTS.maxAgeMinutes),
    membersOnly: membersFilter(raw.membersOnly),
    bankroll: numOrFallback(raw.bankroll, FLIPS_DEFAULTS.bankroll),
    sort: whitelisted(raw.sort, FLIP_SORTS, FLIPS_DEFAULTS.sort),
    sortDir: sortDir(raw.sortDir, FLIPS_DEFAULTS.sortDir),
    page: Math.max(1, Math.floor(num(raw.page, FLIPS_DEFAULTS.page))),
    pageSize: whitelisted(num(raw.pageSize, FLIPS_DEFAULTS.pageSize), FLIP_PAGE_SIZES, FLIPS_DEFAULTS.pageSize),
    ids: readIds(raw.ids),
    maxCapital: numOrFallback(raw.maxCapital, FLIPS_DEFAULTS.maxCapital),
    name: queryString(raw.name).trim(),
  };
}

/** The query string that readFlipsQuery reads back as this query. With ids, the filters are left out. */
export function flipsQueryString(query: FlipsQuery): string {
  const params = new URLSearchParams();
  if (query.bankroll !== null && query.bankroll > 0) {
    params.set('bankroll', String(query.bankroll));
  }
  params.set('sort', query.sort);
  params.set('sortDir', query.sortDir);
  params.set('pageSize', String(query.pageSize));
  params.set('page', String(query.page));
  if (query.ids.length > 0) {
    params.set('ids', query.ids.join(','));
    return params.toString();
  }

  params.set('minVolume', String(query.minVolume));
  params.set('minPrice', String(query.minPrice));
  if (Number.isFinite(query.maxPrice)) {
    params.set('maxPrice', String(query.maxPrice));
  }
  params.set('minMargin', String(query.minMargin));
  params.set('minRoi', String(query.minRoi));
  if (query.minMarginVsAvg > 0) {
    params.set('minMarginVsAvg', String(query.minMarginVsAvg));
  }
  if (Number.isFinite(query.maxAgeMinutes)) {
    params.set('maxAgeMinutes', String(query.maxAgeMinutes));
  }
  params.set('membersOnly', query.membersOnly);
  if (query.maxCapital !== null) {
    params.set('maxCapital', String(query.maxCapital));
  }
  if (query.name) {
    params.set('name', query.name);
  }
  return params.toString();
}
