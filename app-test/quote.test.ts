import { describe, expect, it } from 'vitest';
import vectors from './fixtures/quote-vectors.json';
import { afterBuy, buyOut, impactBps, minWithSlippage, priceWei, sellOut, swapOut, TOTAL_SUPPLY } from '../app/quote';

const E = 10n ** 18n;
const m = { virtualDoge: 1000n * E, feeBps: 100n };
const fresh = { realDoge: 0n, reserveToken: TOTAL_SUPPLY };

describe('quotes match the deployed contract (vectors from quoteBuy/quoteSell on anvil)', () => {
  it(`all ${vectors.length} vectors`, () => {
    let sells = 0;
    for (const v of vectors) {
      const mk = { virtualDoge: BigInt(v.vd), feeBps: BigInt(v.fee) };
      const p = { realDoge: BigInt(v.realDoge), reserveToken: BigInt(v.reserveToken) };
      expect(buyOut(mk, p, BigInt(v.amount)).toString(), JSON.stringify(v)).toBe(v.buy);
      const s = sellOut(mk, p, BigInt(v.amount));
      expect(s === null ? null : s.toString(), JSON.stringify(v)).toBe(v.sell);
      if (v.sell !== null) sells++;
    }
    expect(vectors.length).toBeGreaterThan(200);
    expect(sells).toBeGreaterThan(100);
  });
});

describe('quote edge cases from the Solidity formulas', () => {
  it('zero in gives zero out', () => {
    expect(buyOut(m, fresh, 0n)).toBe(0n);
    expect(sellOut(m, { realDoge: 5n * E, reserveToken: TOTAL_SUPPLY / 2n }, 0n)).toBe(0n);
  });
  it('fee rounds down: below 100 wei at 1% the fee is 0', () => {
    // 99 * 100 / 10000 = 0, so the whole 99 wei counts
    const a = buyOut(m, fresh, 99n);
    const noFee = buyOut({ ...m, feeBps: 0n }, fresh, 99n);
    expect(a).toBe(noFee);
    // 100 wei pays a 1 wei fee
    expect(buyOut(m, fresh, 100n)).toBe(buyOut({ ...m, feeBps: 0n }, fresh, 99n));
  });
  it('tiny amounts can give 0', () => {
    const deep = { realDoge: 0n, reserveToken: 1000n };
    expect(buyOut(m, deep, 1n)).toBe(0n);
    expect(sellOut(m, { realDoge: 10n, reserveToken: TOTAL_SUPPLY }, 1n)).toBe(0n);
  });
  it('a sell above what the pool holds is refused (ExceedsReserve)', () => {
    expect(sellOut(m, { realDoge: 1n * E, reserveToken: TOTAL_SUPPLY - 10n ** 20n }, TOTAL_SUPPLY)).toBeNull();
  });
  it('huge amounts stay exact (no overflow in bigint, output below the reserve)', () => {
    const out = buyOut(m, fresh, 10n ** 40n);
    expect(out).toBeLessThan(TOTAL_SUPPLY);
    expect(out).toBeGreaterThan(TOTAL_SUPPLY - 10n ** 18n);
  });
  it('buy then sell never returns more DOGE', () => {
    for (const d of [1n, 10n ** 15n, E, 77n * E, 5000n * E]) {
      const got = buyOut(m, fresh, d);
      const back = sellOut(m, afterBuy(m, fresh, d), got);
      expect(back === null || back <= d).toBe(true);
    }
  });
  it('swap = sell then buy', () => {
    const a = { realDoge: 100n * E, reserveToken: 900_000_000n * E };
    const b = { realDoge: 3n * E, reserveToken: 990_000_000n * E };
    const doge = sellOut(m, a, 12345n * E)!;
    expect(swapOut(m, a, 12345n * E, b)).toBe(buyOut(m, b, doge));
  });
  it('spot price of a fresh pool is VIRTUAL_DOGE / supply', () => {
    expect(priceWei(m, fresh)).toBe((1000n * E * E) / TOTAL_SUPPLY);
  });
  it('slippage minimum rounds down', () => {
    expect(minWithSlippage(1000n, 200n)).toBe(980n);
    expect(minWithSlippage(999n, 50n)).toBe(994n);
  });
  it('price impact: tiny trades about 0, big trades large, fee not counted', () => {
    const small = buyOut(m, fresh, E / 100n);
    expect(impactBps(m, 'buy', E / 100n, small, fresh)).toBeLessThanOrEqual(1n);
    // 1 DOGE into a 1000 DOGE pool moves the price about 0.1%
    expect(impactBps(m, 'buy', E, buyOut(m, fresh, E), fresh)).toBe(10n); // 9.9 bps, rounded up (never understated)
    const big = buyOut(m, fresh, 1000n * E);
    const imp = impactBps(m, 'buy', 1000n * E, big, fresh);
    expect(imp).toBeGreaterThan(4900n); // half the pool's DOGE side again: about 50%
    expect(imp).toBeLessThan(5100n);
  });
});
