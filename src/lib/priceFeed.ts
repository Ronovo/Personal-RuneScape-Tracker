import { httpError } from './errors.js';
import { makeCacheSlot } from './http.js';
import type { UpstreamFetch } from './http.js';
import type { DayPrices, HourPrices, LatestPrices, MappingItem } from './types.js';
import type { TimeseriesPoint } from '../shared/types.js';

/** Where Grand Exchange prices come from. A feed decides how fresh its answers are; a caller just asks. */
export interface PriceFeed {
  mapping: () => Promise<Map<number, MappingItem>>;
  /** Latest insta-buy and insta-sell for every item. */
  latest: () => Promise<LatestPrices>;
  /** True 24h average prices and volumes. */
  day: () => Promise<DayPrices>;
  /** Average prices over the hour that starts at this Unix time. */
  hour: (timestamp: number) => Promise<HourPrices>;
  timeseries: (id: number, timestep: string) => Promise<Array<TimeseriesPoint>>;
}

const BASE = 'https://prices.runescape.wiki/api/v1/osrs';

// Mapping barely changes. Latest and /24h are shared by movers, item detail, search and flips.
const MAPPING_TTL_MS = 24 * 60 * 60 * 1000;
const LATEST_TTL_MS = 5 * 60 * 1000;
const DAY_TTL_MS = 5 * 60 * 1000;

export function wikiPriceFeed(fetchUpstream: UpstreamFetch): PriceFeed {
  // 502 on non-OK so callers don't parse error HTML as prices.
  async function get<T>(path: string): Promise<T> {
    const res = await fetchUpstream(`${BASE}${path}`);
    if (!res.ok) {
      throw httpError(`Prices API request failed: ${path}`, 502);
    }
    return res.json() as Promise<T>;
  }

  return {
    mapping: makeCacheSlot(MAPPING_TTL_MS, async () => {
      const items = await get<Array<MappingItem>>('/mapping');
      return new Map(items.map((item) => [item.id, item]));
    }),

    latest: makeCacheSlot(LATEST_TTL_MS, async () => (await get<{ data: LatestPrices }>('/latest')).data),

    day: makeCacheSlot(DAY_TTL_MS, async () => (await get<{ data?: DayPrices }>('/24h')).data ?? {}),

    async hour(timestamp) {
      return (await get<{ data: HourPrices }>(`/1h?timestamp=${timestamp}`)).data;
    },

    async timeseries(id, timestep) {
      return (await get<{ data?: Array<TimeseriesPoint> }>(`/timeseries?id=${id}&timestep=${timestep}`)).data ?? [];
    },
  };
}
