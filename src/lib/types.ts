// Server-only shapes: what the OSRS Wiki prices API returns, and what prices.ts works out from it. Shapes the
// client sees too live in src/shared.

import type { Confidence } from '../shared/types.js';

export interface MappingItem {
  id: number;
  name: string;
  members: boolean;
  icon: string;
  limit?: number | null;
  highalch?: number | null;
  lowalch?: number | null;
  examine?: string;
  value?: number;
}

export interface LatestPriceEntry {
  high: number | null;
  highTime?: number | null;
  low: number | null;
  lowTime?: number | null;
}

export type LatestPrices = Record<string, LatestPriceEntry>;

export interface DayEntry {
  avgHighPrice: number | null;
  avgLowPrice: number | null;
  highPriceVolume: number;
  lowPriceVolume: number;
}

export type DayPrices = Record<string, DayEntry>;

/** One hour's average prices. The Wiki sends that hour's volumes too, and nothing reads them. */
export type HourPrices = Record<string, Pick<DayEntry, 'avgHighPrice' | 'avgLowPrice'>>;

export interface ConfidenceInfo {
  confidence: Confidence;
  confidenceWhy: string;
}
