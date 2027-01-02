import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLIPS_DEFAULTS, flipsQueryString, readFlipsQuery } from '../shared/flipsQuery.js';
import type { FlipsQuery } from '../shared/flipsQuery.js';
import { MOVERS_DEFAULTS, moversQueryString, readMoversQuery } from '../shared/moversQuery.js';
import type { MoversQuery } from '../shared/moversQuery.js';

function sent(queryString: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(queryString));
}

test('a movers query the page writes is the query the server reads', () => {
  const queries: Array<MoversQuery> = [
    MOVERS_DEFAULTS,
    { ...MOVERS_DEFAULTS, minVolume: 0, minPrice: 1200, maxPrice: 5000, maxAgeMinutes: 15, hideStale: true },
    { ...MOVERS_DEFAULTS, membersOnly: 'f2p', sort: 'profitPerLimit', sortDir: 'asc', limit: 6, view: 'fallers' },
    { ...MOVERS_DEFAULTS, view: 'random', seed: '1735689600000-42' },
  ];
  for (const query of queries) {
    assert.deepEqual(readMoversQuery(sent(moversQueryString(query))), query);
  }
});

test('a movers request that says nothing, or nothing usable, gets the defaults', () => {
  assert.deepEqual(readMoversQuery({}), MOVERS_DEFAULTS);
  assert.deepEqual(readMoversQuery({
    minVolume: 'lots', minPrice: ['1', '2'], maxPrice: '', maxAgeMinutes: 'soon', hideStale: 'yes', membersOnly: 'vip',
    sort: 'luck', sortDir: 'sideways', limit: 'all', view: 'staircase', seed: ['a', 'b'],
  }), MOVERS_DEFAULTS);
});

test('a seed only travels with the Random view', () => {
  assert.equal(sent(moversQueryString({ ...MOVERS_DEFAULTS, seed: 'kept-for-later' })).seed, undefined);
});

test('a flips query the page writes is the query the server reads', () => {
  const queries: Array<FlipsQuery> = [
    FLIPS_DEFAULTS,
    { ...FLIPS_DEFAULTS, minVolume: 1000, minPrice: 50, maxPrice: 1_000_000, minMargin: 250, minRoi: 2.5,
      minMarginVsAvg: 1.5, maxAgeMinutes: 20 },
    { ...FLIPS_DEFAULTS, membersOnly: 'members', bankroll: 2_000_000, maxCapital: 2_000_000, sort: 'realisticProfit',
      sortDir: 'asc', page: 3, pageSize: 25, name: 'rune' },
  ];
  for (const query of queries) {
    assert.deepEqual(readFlipsQuery(sent(flipsQueryString(query))), query);
  }
});

test('a flips query for named items carries those items and no filters', () => {
  const query: FlipsQuery = { ...FLIPS_DEFAULTS, minVolume: 1000, name: 'rune', ids: [4151, 561], bankroll: 90_000 };
  assert.deepEqual(sent(flipsQueryString(query)),
    { bankroll: '90000', sort: 'profitPerLimit', sortDir: 'desc', pageSize: '50', page: '1', ids: '4151,561' });
  assert.deepEqual(readFlipsQuery(sent(flipsQueryString(query))),
    { ...FLIPS_DEFAULTS, ids: [4151, 561], bankroll: 90_000 });
});

test('a flips request that says nothing, or nothing usable, gets the defaults', () => {
  assert.deepEqual(readFlipsQuery({}), FLIPS_DEFAULTS);
  assert.deepEqual(readFlipsQuery({
    minVolume: 'lots', maxPrice: '', bankroll: '', sort: 'luck', sortDir: 'sideways', page: '-4', pageSize: '999',
    ids: ['1', '2'], maxCapital: 'all of it', name: ['rune', 'bar'],
  }), FLIPS_DEFAULTS);
  assert.deepEqual(readFlipsQuery({ ids: '4151,whip,561.5' }).ids, [4151]);
  assert.deepEqual(readFlipsQuery({ ids: '4151,' }).ids, [4151]);
  assert.deepEqual(readFlipsQuery({ ids: ' , ' }).ids, []);
});
