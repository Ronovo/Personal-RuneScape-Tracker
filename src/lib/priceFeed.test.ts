import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wikiPriceFeed } from './priceFeed.js';

const BASE = 'https://prices.runescape.wiki/api/v1/osrs';

function wiki(answers: Record<string, unknown>): { feed: ReturnType<typeof wikiPriceFeed>; asked: Array<string> } {
  const asked: Array<string> = [];
  const feed = wikiPriceFeed(async (url) => {
    asked.push(url.slice(BASE.length));
    const path = url.slice(BASE.length).split('?')[0]!;
    return path in answers ? Response.json(answers[path]) : new Response('down', { status: 503 });
  });
  return { feed, asked };
}

test('the wiki feed asks each endpoint for what the market needs', async () => {
  const { feed, asked } = wiki({
    '/mapping': [{ id: 4151, name: 'Abyssal whip', members: true, icon: 'Abyssal whip.png' }],
    '/latest': { data: { 4151: { high: 100, low: 90 } } },
    '/24h': { data: { 4151: { avgHighPrice: 99, avgLowPrice: 91, highPriceVolume: 5, lowPriceVolume: 6 } } },
    '/1h': { data: { 4151: { avgHighPrice: 98, avgLowPrice: 92 } } },
    '/timeseries': { data: [{ timestamp: 7, avgHighPrice: 1, avgLowPrice: 2, highPriceVolume: 3, lowPriceVolume: 4 }] },
  });
  assert.equal((await feed.mapping()).get(4151)?.name, 'Abyssal whip');
  assert.deepEqual(await feed.latest(), { 4151: { high: 100, low: 90 } });
  assert.equal((await feed.day())['4151']?.highPriceVolume, 5);
  assert.deepEqual(await feed.hour(3600), { 4151: { avgHighPrice: 98, avgLowPrice: 92 } });
  assert.equal((await feed.timeseries(4151, '6h')).length, 1);
  assert.deepEqual(asked, ['/mapping', '/latest', '/24h', '/1h?timestamp=3600', '/timeseries?id=4151&timestep=6h']);
});

test('the wiki feed keeps the item list, latest prices and 24h averages, and asks again for the rest', async () => {
  const { feed, asked } = wiki({ '/mapping': [], '/latest': { data: {} }, '/24h': { data: {} }, '/1h': { data: {} }, '/timeseries': { data: [] } });
  for (let round = 0; round < 2; round++) {
    await feed.mapping();
    await feed.latest();
    await feed.day();
    await feed.hour(0);
    await feed.timeseries(1, '5m');
  }
  assert.deepEqual(asked, ['/mapping', '/latest', '/24h', '/1h?timestamp=0', '/timeseries?id=1&timestep=5m',
    '/1h?timestamp=0', '/timeseries?id=1&timestep=5m']);
});

test('a wiki answer with no data reads as no 24h averages and no history', async () => {
  const { feed } = wiki({ '/24h': {}, '/timeseries': {} });
  assert.deepEqual(await feed.day(), {});
  assert.deepEqual(await feed.timeseries(2, '1h'), []);
});

test('a failed wiki request is a 502 that names the request', async () => {
  const { feed } = wiki({});
  await assert.rejects(() => feed.latest(), { statusCode: 502, message: 'Prices API request failed: /latest' });
  await assert.rejects(() => feed.timeseries(2, '1h'),
    { statusCode: 502, message: 'Prices API request failed: /timeseries?id=2&timestep=1h' });
});
