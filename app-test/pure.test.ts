import { describe, expect, it } from 'vitest';
import { buildCandles, priceAfter, priceBefore, windowStats, type Trade } from '../app/candles';
import { isLocalHost, resolveConfig, DEV_PARK_KEY } from '../app/config';
import { sniffImage, fitEncode, MAX_IMAGE_BYTES, type ImageType } from '../app/image';
import { rangesBack, rangesForward } from '../app/logs';
import { changeBps, formatAmount, formatBps, formatCompact, formatExact, parseAmount } from '../app/money';
import { TOTAL_SUPPLY } from '../app/quote';
import { age, checkLabel, cleanMultiline, cleanText, lookAlikes, shortAddr, utf8Len } from '../app/text';

const E = 10n ** 18n;

describe('decimal parsing and formatting', () => {
  it('parses exactly', () => {
    expect(parseAmount('10')).toEqual({ ok: true, value: 10n * E });
    expect(parseAmount('0.1')).toEqual({ ok: true, value: E / 10n });
    expect(parseAmount('.5')).toEqual({ ok: true, value: E / 2n });
    expect(parseAmount('1.')).toEqual({ ok: true, value: E });
    expect(parseAmount('0.000000000000000001')).toEqual({ ok: true, value: 1n });
    expect(parseAmount(' 3 ')).toEqual({ ok: true, value: 3n * E });
    expect(parseAmount('123456789.123456789123456789')).toEqual({ ok: true, value: 123456789123456789123456789n });
  });
  it('refuses with a plain reason', () => {
    for (const bad of ['', '.', 'abc', '1e5', '-1', '1.2.3', '0x10', '١٢']) expect(parseAmount(bad).ok, bad).toBe(false);
    expect(parseAmount('1,000')).toMatchObject({ ok: false, reason: 'Use a dot for decimals and no commas' });
    expect(parseAmount('0.0000000000000000001')).toMatchObject({ ok: false, reason: 'At most 18 decimals' });
    expect(parseAmount('9'.repeat(40)).ok).toBe(false);
  });
  it('formats exactly and short (rounding down)', () => {
    expect(formatExact(1500000000000000000n)).toBe('1.5');
    expect(formatExact(1n)).toBe('0.000000000000000001');
    expect(formatExact(0n)).toBe('0');
    expect(formatAmount(2341902_999n * E / 1000n)).toBe('2,341,902');
    expect(formatAmount(10_25n * E / 100n)).toBe('10.25');
    expect(formatAmount(1_99999n * E / 100000n)).toBe('1.9999');
    expect(formatAmount(3012345678901n)).toBe('0.000003012');
    expect(formatAmount(0n)).toBe('0');
    expect(formatAmount(1n)).toBe('0.000000000000000001');
    expect(formatCompact(2_345_678n * E)).toBe('2.34M');
    expect(formatCompact(TOTAL_SUPPLY)).toBe('1B');
    expect(formatCompact(512n * E)).toBe('512');
  });
  it('percent changes', () => {
    expect(formatBps(changeBps(100n, 104n)!)).toBe('+4.00%');
    expect(formatBps(changeBps(1000n, 994n)!)).toBe('-0.60%');
    expect(formatBps(0n)).toBe('0.00%');
    expect(changeBps(0n, 5n)).toBeNull();
  });
});

const V = 1000n * E;
function trade(ts: number, isBuy: boolean, doge: bigint, tokens: bigint, realDoge: bigint, reserveToken: bigint, i = 0): Trade {
  return { token: '0xT', trader: '0xA', isBuy, doge, tokens, realDoge, reserveToken, block: ts, logIndex: i, tx: '0x' + ts.toString(16) + i, ts };
}

describe('candles', () => {
  // a buy then a sell then a buy, with known reserves after each
  const t1 = trade(1000, true, 10n * E, 9_900_000n * E, 10n * E, TOTAL_SUPPLY - 9_900_000n * E);
  const t2 = trade(1100, false, 2n * E, 2_000_000n * E, 8n * E, TOTAL_SUPPLY - 7_900_000n * E);
  const t3 = trade(1500, true, 50n * E, 40_000_000n * E, 58n * E, TOTAL_SUPPLY - 47_900_000n * E);
  it('first candle opens at the price before the first trade', () => {
    const c = buildCandles([t1], V, 300);
    expect(c).toHaveLength(1);
    expect(c[0]!.o).toBe((V * E) / TOTAL_SUPPLY);
    expect(c[0]!.c).toBe(priceAfter(V, t1));
    expect(priceBefore(V, t1)).toBe((V * E) / TOTAL_SUPPLY);
  });
  it('several trades in one bucket: high, low, close, volume', () => {
    const c = buildCandles([t1, t2], V, 300);
    expect(c).toHaveLength(1);
    expect(c[0]!.t).toBe(900);
    expect(c[0]!.h).toBe(priceAfter(V, t1));
    expect(c[0]!.l).toBe(c[0]!.o);
    expect(c[0]!.c).toBe(priceAfter(V, t2));
    expect(c[0]!.v).toBe(12n * E);
    expect(c[0]!.n).toBe(2);
  });
  it('gaps become flat candles at the last close', () => {
    const c = buildCandles([t1, t2, t3], V, 100);
    expect(c.map((x) => x.t)).toEqual([1000, 1100, 1200, 1300, 1400, 1500]);
    const flat = c[2]!;
    expect(flat.v).toBe(0n);
    expect(flat.o).toBe(priceAfter(V, t2));
    expect(flat.h).toBe(flat.l);
    expect(c[5]!.o).toBe(priceAfter(V, t2));
    expect(c[5]!.c).toBe(priceAfter(V, t3));
  });
  it('continues flat up to "until" and keeps only the newest max', () => {
    const c = buildCandles([t1, t2, t3], V, 100, { until: 2000 });
    expect(c[c.length - 1]!.t).toBe(2000);
    const few = buildCandles([t1, t2, t3], V, 100, { until: 2000, max: 3 });
    expect(few.map((x) => x.t)).toEqual([1800, 1900, 2000]);
    expect(few[0]!.o).toBe(priceAfter(V, t3));
  });
  it('no trades, no candles', () => {
    expect(buildCandles([], V, 300)).toEqual([]);
  });
  it('24h window stats', () => {
    const now = 1500 + 86400 - 50;
    const s = windowStats([t1, t2, t3], V, now);
    expect(s.openWei).toBe(priceBefore(V, t3)); // t1, t2 older than 24h
    const s2 = windowStats([t1, t2, t3], V, 1600);
    expect(s2.openWei).toBe(priceBefore(V, t1));
    expect(s2.tradesHour).toBe(3);
    expect(s2.volumeHour).toBe(62n * E);
  });
});

describe('log ranges never exceed logRange', () => {
  it('backwards, newest first', () => {
    expect(rangesBack(25, 3, 10)).toEqual([[16, 25], [6, 15], [3, 5]]);
    expect(rangesBack(5, 5, 10000)).toEqual([[5, 5]]);
    expect(rangesBack(4, 5, 10)).toEqual([]);
    for (const [lo, hi] of rangesBack(123456, 7, 10000)) expect(hi - lo + 1).toBeLessThanOrEqual(10000);
  });
  it('forwards, oldest first', () => {
    expect(rangesForward(1, 25, 10)).toEqual([[1, 10], [11, 20], [21, 25]]);
    expect(rangesForward(5, 4, 10)).toEqual([]);
  });
});

describe('text', () => {
  it('byte lengths are UTF-8 bytes', () => {
    expect(utf8Len('WOW')).toBe(3);
    expect(utf8Len('é')).toBe(2);
    expect(utf8Len('🐕')).toBe(4);
    expect(checkLabel('🐕🐕🐕', 'ticker', 1, 10)).toMatchObject({ ok: false, bytes: 12 });
    expect(checkLabel('🐕🐕', 'ticker', 1, 10)).toMatchObject({ ok: true, bytes: 8 });
    expect(checkLabel('', 'name', 1, 32).ok).toBe(false);
    expect(checkLabel('a'.repeat(32), 'name', 1, 32).ok).toBe(true);
    expect(checkLabel('a'.repeat(33), 'name', 1, 32).ok).toBe(false);
    expect(checkLabel('a\u0007b', 'name', 1, 32).ok).toBe(false);
    expect(checkLabel('a\u007fb', 'name', 1, 32).ok).toBe(false);
    expect(checkLabel('x'.repeat(280), 'description', 0, 280, false).ok).toBe(true);
    expect(checkLabel('é'.repeat(141), 'description', 0, 280, false).ok).toBe(false);
  });
  it('strips controls, bidi overrides and invisibles', () => {
    expect(cleanText('Much\u202EWow')).toBe('Much Wow');
    expect(cleanText('  a\u0000b\u200Bc\u2066d\u2069 ')).toBe('a b c d');
    expect(cleanText('x'.repeat(10), 4)).toBe('xxxx…');
    expect(cleanText('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>'); // shown as text, never markup
    expect(cleanMultiline('a\n\n\n\nb\u202E')).toBe('a\n\nb');
  });
  it('look-alike names: only the newer coin is marked', () => {
    const s = lookAlikes([
      { token: '0xA', name: 'Much Wow', symbol: 'WOW', index: 0 },
      { token: '0xB', name: 'much wow', symbol: 'MW', index: 1 },
      { token: '0xC', name: 'Other', symbol: 'wow', index: 2 },
      { token: '0xD', name: 'Fine', symbol: 'FINE', index: 3 },
      { token: '0xE', name: 'Ｍｕｃｈ Ｗｏｗ', symbol: 'X', index: 4 }, // full-width letters
      { token: '0xF', name: 'Much\u202EWow', symbol: 'Y', index: 5 },
    ]);
    expect([...s].sort()).toEqual(['0xb', '0xc', '0xe', '0xf']);
  });
  it('short forms', () => {
    expect(shortAddr('0x1234567890abcdef1234567890abcdef12345678')).toBe('0x1234…5678');
    expect(age(5)).toBe('now');
    expect(age(125)).toBe('2m');
    expect(age(7200)).toBe('2h');
    expect(age(86400 * 3)).toBe('3d');
  });
});

describe('image sniffing', () => {
  const pad = (b: number[]) => new Uint8Array([...b, ...new Array(20).fill(0)]);
  it('accepts PNG, JPEG, WebP by magic number', () => {
    expect(sniffImage(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImage(pad([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImage(pad([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]))).toBe('image/webp');
  });
  it('refuses SVG, GIF, HTML, empty, too big and RIFF that is not WebP', () => {
    const t = new TextEncoder();
    expect(sniffImage(t.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(t.encode('GIF89a............'))).toBeNull();
    expect(sniffImage(t.encode('<html><body>hi</body></html>'))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
    expect(sniffImage(pad([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20]))).toBeNull();
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(sniffImage(big)).toBeNull();
  });
  it('fitEncode steps quality down, then falls back from WebP to JPEG to PNG', async () => {
    const magic: Record<ImageType, number[]> = {
      'image/webp': [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
      'image/jpeg': [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0],
      'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
    };
    const make = (type: ImageType, size: number) => {
      const b = new Uint8Array(size);
      b.set(magic[type]);
      return b;
    };
    const tried: string[] = [];
    // WebP fits at quality 0.62
    const r1 = await fitEncode(async (type, q) => {
      tried.push(type + q);
      return make(type, type === 'image/webp' ? Math.round(20000 * q * q) : 9000);
    });
    expect(r1?.type).toBe('image/webp');
    expect(r1!.bytes.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    // a browser that answers WebP requests with PNG: JPEG is used
    const r2 = await fitEncode(async (type, q) => (type === 'image/webp' ? make('image/png', 100) : make(type, Math.round(12000 * q))));
    expect(r2?.type).toBe('image/jpeg');
    // nothing fits
    expect(await fitEncode(async (type) => make(type, 9000))).toBeNull();
  });
});

describe('?dev only on localhost', () => {
  const get = (v: string | null) => () => v;
  const raw = { chainId: 6281971, rpc: 'https://rpc.testnet.dogeos.com/', park: '', deployBlock: 0, logRange: 10000 };
  const P = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  it('localhost hosts', () => {
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('127.0.0.1')).toBe(true);
    expect(isLocalHost('dogejs.com')).toBe(false);
    expect(isLocalHost('127.0.0.1.evil.com')).toBe(false);
    expect(isLocalHost('localhost.dogejs.com')).toBe(false);
  });
  it('dev on localhost uses the local chain and the given park', () => {
    const c = resolveConfig(raw, { hostname: '127.0.0.1', search: '?dev&park=' + P }, get(null));
    expect(c).toMatchObject({ dev: true, rpc: 'http://127.0.0.1:8545', chainId: 31337, park: P, explorer: '' });
    const c2 = resolveConfig(raw, { hostname: 'localhost', search: '?dev' }, (k) => (k === DEV_PARK_KEY ? P : null));
    expect(c2.park).toBe(P);
  });
  it('dev elsewhere is ignored', () => {
    const c = resolveConfig(raw, { hostname: 'dogejs.com', search: '?dev&park=' + P }, get(P));
    expect(c).toMatchObject({ dev: false, rpc: 'https://rpc.testnet.dogeos.com/', chainId: 6281971, park: '' });
  });
  it('bad config values fall back', () => {
    const c = resolveConfig({ chainId: 'x', rpc: 'javascript:alert(1)', park: '0x123', logRange: -5, explorer: 'ftp://x' }, { hostname: 'dogejs.com', search: '' }, get(null));
    expect(c.chainId).toBe(6281971);
    expect(c.rpc).toBe('https://rpc.testnet.dogeos.com/');
    expect(c.park).toBe('');
    expect(c.logRange).toBe(10000);
    expect(c.explorer).toBe('https://dogeos-testnet.l2scan.co');
  });
});
