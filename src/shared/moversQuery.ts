import { clamp, membersFilter, num, numOrFallback, sortDir, whitelisted } from './queryValues.js';
import type { RawQuery } from './queryValues.js';
import { GE_VIEWS } from './types.js';
import type { GeView, MembersFilter, SortDir } from './types.js';

const MOVERS_SORTS = ['pctChange', 'volume', 'price', 'marginAfterTax', 'profitPerLimit'] as const;
export type MoversSort = typeof MOVERS_SORTS[number];

/** What the Grand Exchange page asks /api/ge/movers for. */
export interface MoversQuery {
  minVolume: number;
  minPrice: number;
  /** Infinity for no cap. */
  maxPrice: number;
  /** Infinity for any age. */
  maxAgeMinutes: number;
  hideStale: boolean;
  membersOnly: MembersFilter;
  sort: MoversSort;
  sortDir: SortDir;
  limit: number;
  view: GeView;
  /** Orders the Random view: one seed, one order. */
  seed: string;
}

/** What a request gets for whatever it leaves out, and what the page's filter row starts on. */
export const MOVERS_DEFAULTS: MoversQuery = {
  minVolume: 500,
  minPrice: 50,
  maxPrice: Infinity,
  maxAgeMinutes: Infinity,
  hideStale: false,
  membersOnly: 'all',
  sort: 'pctChange',
  sortDir: 'desc',
  limit: 25,
  view: 'risers',
  seed: '',
};

const MAX_LIMIT = 50;
const MAX_SEED_LENGTH = 64;

/**
 * Reads a movers query from a request's query string, or from the text in the page's filter row. Whatever is
 * left out or not understood takes its default.
 */
export function readMoversQuery(raw: RawQuery): MoversQuery {
  return {
    minVolume: num(raw.minVolume, MOVERS_DEFAULTS.minVolume),
    minPrice: num(raw.minPrice, MOVERS_DEFAULTS.minPrice),
    maxPrice: numOrFallback(raw.maxPrice, MOVERS_DEFAULTS.maxPrice),
    maxAgeMinutes: numOrFallback(raw.maxAgeMinutes, MOVERS_DEFAULTS.maxAgeMinutes),
    hideStale: raw.hideStale === '1' || raw.hideStale === 'true',
    membersOnly: membersFilter(raw.membersOnly),
    sort: whitelisted(raw.sort, MOVERS_SORTS, MOVERS_DEFAULTS.sort),
    sortDir: sortDir(raw.sortDir, MOVERS_DEFAULTS.sortDir),
    limit: clamp(num(raw.limit, MOVERS_DEFAULTS.limit), 1, MAX_LIMIT),
    view: whitelisted(raw.view, GE_VIEWS, MOVERS_DEFAULTS.view),
    seed: typeof raw.seed === 'string' ? raw.seed.slice(0, MAX_SEED_LENGTH) : '',
  };
}

/** The query string that readMoversQuery reads back as this query. */
export function moversQueryString(query: MoversQuery): string {
  const params = new URLSearchParams({
    minVolume: String(query.minVolume),
    minPrice: String(query.minPrice),
    membersOnly: query.membersOnly,
    sort: query.sort,
    sortDir: query.sortDir,
    hideStale: query.hideStale ? '1' : '0',
    limit: String(query.limit),
    view: query.view,
  });
  if (query.view === 'random') {
    params.set('seed', query.seed);
  }
  if (Number.isFinite(query.maxPrice)) {
    params.set('maxPrice', String(query.maxPrice));
  }
  if (Number.isFinite(query.maxAgeMinutes)) {
    params.set('maxAgeMinutes', String(query.maxAgeMinutes));
  }
  return params.toString();
}
