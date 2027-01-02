import type { PriceFeed } from './priceFeed.js';
import type { DayPrices, HourPrices, LatestPrices, MappingItem } from './types.js';
import type { TimeseriesPoint } from '../shared/types.js';

export interface MemoryPrices {
  mapping: Array<MappingItem>;
  latest: LatestPrices;
  day?: DayPrices;
  hour?: (timestamp: number) => HourPrices;
  timeseries?: (id: number, timestep: string) => Array<TimeseriesPoint>;
}

/** A price feed that answers from values in memory, for tests. */
export function memoryPriceFeed(prices: MemoryPrices): PriceFeed {
  const byId = new Map(prices.mapping.map((item) => [item.id, item]));
  return {
    mapping: async () => byId,
    latest: async () => prices.latest,
    day: async () => prices.day ?? {},
    hour: async (timestamp) => prices.hour?.(timestamp) ?? {},
    timeseries: async (id, timestep) => prices.timeseries?.(id, timestep) ?? [],
  };
}
