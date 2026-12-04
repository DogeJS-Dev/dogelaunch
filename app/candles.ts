/** Trades (from Trade logs) and candles built from them. */
import { tradePriceWei } from './quote';

export interface Trade {
  token: string; // checksummed
  trader: string; // checksummed
  isBuy: boolean;
  doge: bigint;
  tokens: bigint;
  realDoge: bigint; // after the trade
  reserveToken: bigint; // after the trade
  block: number;
  logIndex: number;
  tx: string;
  ts: number; // block timestamp, seconds
}

export interface Candle {
  t: number; // bucket start, seconds
  o: bigint;
  h: bigint;
  l: bigint;
  c: bigint;
  v: bigint; // DOGE volume, wei
  n: number; // trades
}

export const tradeKey = (t: { tx: string; logIndex: number }): string => t.tx.toLowerCase() + ':' + t.logIndex;

/** Oldest first, by block then log index. */
export function sortTrades(list: Trade[]): Trade[] {
  return list.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
}

/** Price after the trade, DOGE wei per whole token. */
export function priceAfter(v: bigint, t: Trade): bigint {
  return tradePriceWei(v, t.realDoge, t.reserveToken);
}

/** Price just before the trade, from the reserves in its event. */
export function priceBefore(v: bigint, t: Trade): bigint {
  const realDoge = t.isBuy ? t.realDoge - t.doge : t.realDoge + t.doge;
  const reserve = t.isBuy ? t.reserveToken + t.tokens : t.reserveToken - t.tokens;
  return tradePriceWei(v, realDoge < 0n ? 0n : realDoge, reserve);
}

/**
 * Candles of `interval` seconds from trades sorted oldest first. Each candle opens at the previous close (the first one
 * at the price before its first trade). Empty buckets between trades become flat candles with no volume, and so do
 * buckets after the last trade up to `until` (seconds), if given. At most `max` candles (the newest) are returned.
 */
export function buildCandles(trades: Trade[], virtualDoge: bigint, interval: number, opts: { until?: number; max?: number } = {}): Candle[] {
  if (trades.length === 0 || interval <= 0) return [];
  const max = opts.max ?? 400;
  const first = trades[0]!;
  const lastTs = trades[trades.length - 1]!.ts;
  const endBucket = Math.floor(Math.max(lastTs, opts.until ?? 0) / interval) * interval;
  const firstBucket = Math.floor(first.ts / interval) * interval;
  const startBucket = Math.max(firstBucket, endBucket - (max - 1) * interval);
  let close = priceBefore(virtualDoge, first);
  const out: Candle[] = [];
  let cur: Candle | null = null;
  const flatUntil = (bucket: number) => {
    // flat candles for every empty bucket before `bucket`
    let t = cur ? cur.t + interval : startBucket;
    for (; t < bucket; t += interval) out.push({ t, o: close, h: close, l: close, c: close, v: 0n, n: 0 });
  };
  for (const tr of trades) {
    const p = priceAfter(virtualDoge, tr);
    const b = Math.floor(tr.ts / interval) * interval;
    if (b < startBucket) {
      close = p; // before the window: only moves the running close
      continue;
    }
    if (!cur || b !== cur.t) {
      if (cur) out.push(cur);
      flatUntil(b);
      cur = { t: b, o: close, h: close, l: close, c: close, v: 0n, n: 0 };
    }
    if (p > cur.h) cur.h = p;
    if (p < cur.l) cur.l = p;
    cur.c = p;
    cur.v += tr.doge;
    cur.n += 1;
    close = p;
  }
  if (cur) out.push(cur);
  // flat candles after the last trade, up to `until`
  const lastT: number = out.length ? out[out.length - 1]!.t : startBucket - interval;
  for (let t = lastT + interval; t <= endBucket; t += interval) out.push({ t, o: close, h: close, l: close, c: close, v: 0n, n: 0 });
  return out.slice(-max);
}

export interface Stats {
  /** Price at the start of the window (or before the first trade if the coin is younger), null without trades in it. */
  openWei: bigint | null;
  tradesHour: number;
  volumeHour: bigint;
}

/**
 * Change and activity for one coin from its trades (sorted oldest first): the price at `now - 24h` is the price just
 * before the first trade inside the window, so for a younger coin it is the launch price.
 */
export function windowStats(trades: Trade[], virtualDoge: bigint, now: number): Stats {
  const dayAgo = now - 86400;
  const hourAgo = now - 3600;
  let openWei: bigint | null = null;
  let tradesHour = 0;
  let volumeHour = 0n;
  for (const t of trades) {
    if (t.ts >= dayAgo && openWei === null) openWei = priceBefore(virtualDoge, t);
    if (t.ts >= hourAgo) {
      tradesHour++;
      volumeHour += t.doge;
    }
  }
  return { openWei, tradesHour, volumeHour };
}
