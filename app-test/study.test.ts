import { describe, expect, it } from 'vitest';
import { headline, rangeWords, rsi, rsiWords, sinceStats, sma, study, type N } from '../app/study';

const mk = (closes: number[], vols?: number[]): N[] =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1]! : c;
    return { t: i * 300, o, h: Math.max(o, c), l: Math.min(o, c), c, v: vols ? vols[i]! : 1, n: 1 };
  });

describe('study', () => {
  it('sma is null until there are enough candles', () => {
    expect(sma(mk([1, 2, 3, 4]), 3)).toEqual([null, null, 2, 3]);
  });
  it('rsi: all gains is 100, all losses is 0, flat is 50, too short is null', () => {
    expect(rsi(mk(Array.from({ length: 20 }, (_, i) => 1 + i)))).toBe(100);
    expect(rsi(mk(Array.from({ length: 20 }, (_, i) => 100 - i)))).toBeCloseTo(0, 6);
    expect(rsi(mk(Array.from({ length: 20 }, () => 5)))).toBe(50);
    expect(rsi(mk([1, 2, 3]))).toBeNull();
  });
  it('a steady climb reads as going up with every check that can be told', () => {
    const vols = Array.from({ length: 60 }, (_, i) => (i >= 55 ? 9 : 1));
    const s = study(mk(Array.from({ length: 60 }, (_, i) => 1 + i * 0.01), vols));
    expect(s.direction).toBe('up');
    expect(s.known).toBe(5);
    expect(s.up).toBe(5);
    expect(s.high!.i).toBe(59);
    expect(s.low!.i).toBe(0);
    expect(s.runs.green).toBe(59);
    expect(s.range!.pct).toBe(100);
  });
  it('a steady fall reads as going down', () => {
    const s = study(mk(Array.from({ length: 60 }, (_, i) => 2 - i * 0.01)));
    expect(s.direction).toBe('down');
    expect(s.up).toBe(0);
    expect(s.runs.red).toBe(59);
  });
  it('a young chart only counts the checks it can tell, and one trade is "new"', () => {
    const s = study(mk([1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6]));
    expect(s.known).toBe(1);
    expect(s.direction).toBe('new');
    expect(s.rsi).toBeNull();
    expect(study(mk([1])).direction).toBe('new');
    expect(study([]).direction).toBe('new');
  });
  it('finds the biggest move and the busiest candle', () => {
    const s = study(mk([1, 1.01, 1.5, 1.49, 1.48], [1, 1, 2, 9, 1]));
    expect(s.biggest!.i).toBe(2);
    expect(s.biggest!.value).toBeCloseTo(48.51, 1);
    expect(s.busiest!.i).toBe(3);
  });
  it('words', () => {
    expect(headline('WOW', 'up')).toBe('WOW is going up. Much wow.');
    expect(rsiWords(33)).toMatch(/^Soft: RSI 33 of 100/);
    expect(rangeWords(13)).toMatch(/^Near the bottom/);
  });
  it('sinceStats opens at the last price before the window', () => {
    const tr = [1, 2, 3].map((i) => ({ ts: i * 100, doge: 2n * 10n ** 18n, trader: i === 3 ? '0xA' : '0xa' }));
    const px = [
      { before: 1, after: 2 },
      { before: 2, after: 5 },
      { before: 5, after: 4 },
    ];
    expect(sinceStats(tr, px, 150)).toEqual({ open: 2, high: 5, low: 2, now: 4, volume: 4, trades: 2, traders: 1 });
    expect(sinceStats(tr, px, 999)).toEqual({ open: 4, high: 4, low: 4, now: 4, volume: 0, trades: 0, traders: 0 });
    expect(sinceStats([], [], 0)).toBeNull();
  });
});
