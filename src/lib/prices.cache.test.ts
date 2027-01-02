import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryPriceFeed } from './memoryPriceFeed.test.js';
import { getFlipCandidates, getItemDetail, getMovers, openMarket } from './prices.js';

const ITEMS = 301;
const now = Math.floor(Date.now() / 1000);
const ids = Array.from({ length: ITEMS }, (_, i) => i + 1);
let historyRequests: number[] = [];

const market = openMarket(memoryPriceFeed({
  mapping: ids.map((id) => ({ id, name: `Item ${id}`, members: false, icon: 'item.png', limit: 10, highalch: 0 })),
  latest: Object.fromEntries(ids.map((id) => [id, { high: 100, highTime: now, low: 90, lowTime: now }])),
  timeseries: (id) => {
    historyRequests.push(id);
    return [];
  },
}));

test('the item page cache keeps the latest 300 items and drops the oldest', async () => {
  for (let id = 1; id <= ITEMS; id++) await getItemDetail(market, id, '1w');
  historyRequests = [];
  await getItemDetail(market, ITEMS, '1w');
  assert.deepEqual(historyRequests, []);
  await getItemDetail(market, 2, '1w');
  assert.deepEqual(historyRequests, []);
  await getItemDetail(market, 1, '1w');
  assert.deepEqual(historyRequests, [1]);
});

test('two markets on one feed keep their own item pages', async () => {
  const other = openMarket(market.feed);
  await getItemDetail(market, 5, '1w');
  historyRequests = [];
  await getItemDetail(market, 5, '1w');
  await getItemDetail(other, 5, '1w');
  assert.deepEqual(historyRequests, [5]);
});

test('movers and flips are worked out again when the feed has new prices, and not before', async () => {
  let hourRequests = 0;
  const prices = {
    mapping: [{ id: 1, name: 'Item 1', members: false, icon: 'item.png', limit: 10, highalch: 0 }],
    latest: { 1: { high: 100, highTime: now, low: 90, lowTime: now } },
    day: { 1: { avgHighPrice: 100, avgLowPrice: 90, highPriceVolume: 500, lowPriceVolume: 500 } },
    hour: () => {
      hourRequests += 1;
      return { 1: { avgHighPrice: 80, avgLowPrice: 80 } };
    },
  };
  const fresh = openMarket(memoryPriceFeed(prices));
  const everything = { minVolume: 0, minPrice: 0 };
  const moverPrice = async (): Promise<number | undefined> => {
    const { risers = [], fallers = [] } = await getMovers(fresh, everything);
    return [...risers, ...fallers][0]?.currentPrice;
  };

  assert.equal(await moverPrice(), 100);
  assert.equal(await moverPrice(), 100);
  assert.equal(hourRequests, 3);
  assert.equal((await getFlipCandidates(fresh, everything)).items[0]?.sell, 100);

  prices.latest = { 1: { high: 200, highTime: now, low: 90, lowTime: now } };
  assert.equal(await moverPrice(), 200);
  assert.equal(hourRequests, 6);
  assert.equal((await getFlipCandidates(fresh, everything)).items[0]?.sell, 200);
});
