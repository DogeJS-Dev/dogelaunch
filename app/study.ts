/**
 * Plain readings of a candle chart, the same ideas as the Doge Moon page: which way it is going (five simple checks),
 * momentum (RSI), where the price sits in its recent range, and the marks worth pointing at (highest, lowest, biggest
 * move, busiest moment). Everything here describes the chart as it is. Nothing here is advice.
 */
import type { Candle } from './candles';

export interface N {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number;
}

export const toNum = (c: Candle): N => ({ t: c.t, o: Number(c.o) / 1e18, h: Number(c.h) / 1e18, l: Number(c.l) / 1e18, c: Number(c.c) / 1e18, v: Number(c.v) / 1e18, n: c.n });

/** Simple moving average of the closes; null until `period` candles exist. */
export function sma(cs: N[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < cs.length; i++) {
    sum += cs[i]!.c;
    if (i >= period) sum -= cs[i - period]!.c;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

/** Wilder's RSI of the closes; null with fewer than period + 1 candles. A chart that never moved reads 50. */
export function rsi(cs: N[], period = 14): number | null {
  if (cs.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = cs[i]!.c - cs[i - 1]!.c;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < cs.length; i++) {
    const d = cs[i]!.c - cs[i - 1]!.c;
    gain = (gain * (period - 1) + Math.max(0, d)) / period;
    loss = (loss * (period - 1) + Math.max(0, -d)) / period;
  }
  if (gain === 0 && loss === 0) return 50;
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

export interface Check {
  label: string;
  /** null: not enough candles yet to tell. */
  ok: boolean | null;
}

export interface Mark {
  /** Index into the candles given to study(). */
  i: number;
  t: number;
  value: number;
}

export interface Study {
  candles: number;
  traded: number; // candles with at least one trade
  checks: Check[];
  known: number; // checks that could be told
  up: number; // checks that point up
  direction: 'up' | 'down' | 'sideways' | 'new';
  rsi: number | null;
  /** Where the last close sits between the low and the high of the last 50 candles, 0 to 100. */
  range: { pct: number; lo: number; hi: number } | null;
  /** Average size of a candle (high to low) as a percentage of its price, over the last 20 traded candles. */
  swing: number | null;
  high: Mark | null;
  low: Mark | null;
  /** Biggest single candle move, open to close, as a signed percentage. */
  biggest: Mark | null;
  /** The candle with the most DOGE traded. */
  busiest: Mark | null;
  /** Longest runs of candles in a row that closed up and that closed down (flat candles break a run). */
  runs: { green: number; red: number };
  avg20: (number | null)[];
  last: number;
}

export function study(cs: N[]): Study {
  const n = cs.length;
  const traded = cs.filter((c) => c.n > 0).length;
  const a20 = sma(cs, 20);
  const a50 = sma(cs, 50);
  const last = n ? cs[n - 1]!.c : 0;
  const s20 = n ? a20[n - 1]! : null;
  const s50 = n ? a50[n - 1]! : null;
  const s20before = n > 5 ? a20[n - 6]! : null;
  const before5 = n > 5 ? cs[n - 6]!.c : null;
  // volume while the price rose: the last 5 candles against the 20 before them
  let volOk: boolean | null = null;
  if (n >= 25) {
    const recent = cs.slice(-5).reduce((s, c) => s + c.v, 0) / 5;
    const usual = cs.slice(-25, -5).reduce((s, c) => s + c.v, 0) / 20;
    volOk = recent > usual && cs[n - 1]!.c > cs[n - 5]!.o;
  }
  const checks: Check[] = [
    { label: 'Price is above its 20-candle average', ok: s20 === null ? null : last > s20 },
    { label: 'The 20-candle average is above the 50-candle average', ok: s20 === null || s50 === null ? null : s20 > s50 },
    { label: 'The 20-candle average is rising (higher than 5 candles ago)', ok: s20 === null || s20before === null ? null : s20 > s20before },
    { label: 'Price is higher than 5 candles ago', ok: before5 === null ? null : last > before5 },
    { label: 'More DOGE traded than usual while the price rose', ok: volOk },
  ];
  const known = checks.filter((c) => c.ok !== null).length;
  const up = checks.filter((c) => c.ok === true).length;
  let direction: Study['direction'] = 'new';
  if (traded >= 2 && known >= 2) {
    const share = up / known;
    direction = share >= 0.6 ? 'up' : share <= 0.4 ? 'down' : 'sideways';
    // a chart whose last candles did not move at all is going sideways, whatever the averages say
    if (n > 5 && cs.slice(-6).every((c) => c.c === last && c.n === 0)) direction = 'sideways';
  }

  let high: Mark | null = null;
  let low: Mark | null = null;
  let biggest: Mark | null = null;
  let busiest: Mark | null = null;
  let green = 0;
  let red = 0;
  let g = 0;
  let r = 0;
  for (let i = 0; i < n; i++) {
    const c = cs[i]!;
    if (!high || c.h > high.value) high = { i, t: c.t, value: c.h };
    if (!low || c.l < low.value) low = { i, t: c.t, value: c.l };
    if (c.n > 0 && c.o > 0) {
      const pct = ((c.c - c.o) / c.o) * 100;
      if (!biggest || Math.abs(pct) > Math.abs(biggest.value)) biggest = { i, t: c.t, value: pct };
      if (!busiest || c.v > busiest.value) busiest = { i, t: c.t, value: c.v };
    }
    if (c.c > c.o) {
      g++;
      r = 0;
    } else if (c.c < c.o) {
      r++;
      g = 0;
    } else {
      g = 0;
      r = 0;
    }
    green = Math.max(green, g);
    red = Math.max(red, r);
  }
  if (biggest && biggest.value === 0) biggest = null;

  let range: Study['range'] = null;
  if (n >= 2) {
    const w = cs.slice(-50);
    const lo = Math.min(...w.map((c) => c.l));
    const hi = Math.max(...w.map((c) => c.h));
    if (hi > lo) range = { pct: Math.max(0, Math.min(100, ((last - lo) / (hi - lo)) * 100)), lo, hi };
  }
  const moved = cs.filter((c) => c.n > 0 && c.c > 0).slice(-20);
  const swing = moved.length >= 3 ? (moved.reduce((s, c) => s + (c.h - c.l) / c.c, 0) / moved.length) * 100 : null;

  return { candles: n, traded, checks, known, up, direction, rsi: traded >= 2 ? rsi(cs) : null, range, swing, high, low, biggest, busiest, runs: { green, red }, avg20: a20, last };
}

/** Plain words for an RSI value. */
export function rsiWords(v: number): string {
  const r = Math.round(v);
  if (v >= 70) return `Hot: RSI ${r} of 100. Rises have been much bigger than falls over the last 14 candles.`;
  if (v >= 55) return `Firm: RSI ${r} of 100. Rises have been a little bigger than falls over the last 14 candles.`;
  if (v > 45) return `Even: RSI ${r} of 100. Rises and falls have been about the same over the last 14 candles.`;
  if (v > 30) return `Soft: RSI ${r} of 100. Falls have been a little bigger than rises over the last 14 candles.`;
  return `Cold: RSI ${r} of 100. Falls have been much bigger than rises over the last 14 candles.`;
}

export function rangeWords(pct: number): string {
  const p = Math.round(pct);
  const where = pct >= 80 ? 'Near the top' : pct >= 60 ? 'In the upper part' : pct > 40 ? 'Around the middle' : pct > 20 ? 'In the lower part' : 'Near the bottom';
  return `${where} of its last 50 candles: ${p}% of the way from the low to the high.`;
}

export function swingWords(pct: number): string {
  const kind = pct >= 8 ? 'Wild' : pct >= 3 ? 'Lively' : pct >= 1 ? 'Normal' : 'Calm';
  return `${kind}: a candle with trades spans about ${pct < 10 ? pct.toFixed(1) : Math.round(pct)}% from its low to its high.`;
}

/** The Doge-speak headline for a direction. */
export function headline(symbol: string, d: Study['direction']): string {
  if (d === 'up') return `${symbol} is going up. Much wow.`;
  if (d === 'down') return `${symbol} is going down. Much patience.`;
  if (d === 'sideways') return `${symbol} is going sideways. Very nap.`;
  return `${symbol} is brand new. Such fresh.`;
}

export interface DayStats {
  open: number;
  high: number;
  low: number;
  now: number;
  volume: number;
  trades: number;
  traders: number;
}

/** Open, high, low, volume, trades and traders since `from` (seconds) from a coin's trades (oldest first). */
export function sinceStats(trades: { ts: number; doge: bigint; trader: string }[], prices: { before: number; after: number }[], from: number): DayStats | null {
  let s: DayStats | null = null;
  const who = new Set<string>();
  let lastBefore: number | null = null;
  for (let i = 0; i < trades.length; i++) {
    const t = trades[i]!;
    const p = prices[i]!;
    if (t.ts < from) {
      lastBefore = p.after;
      continue;
    }
    if (!s) {
      const open = lastBefore ?? p.before;
      s = { open, high: open, low: open, now: open, volume: 0, trades: 0, traders: 0 };
    }
    s.high = Math.max(s.high, p.after);
    s.low = Math.min(s.low, p.after);
    s.now = p.after;
    s.volume += Number(t.doge) / 1e18;
    s.trades++;
    who.add(t.trader.toLowerCase());
  }
  if (!s) return lastBefore === null ? null : { open: lastBefore, high: lastBefore, low: lastBefore, now: lastBefore, volume: 0, trades: 0, traders: 0 };
  s.traders = who.size;
  return s;
}
