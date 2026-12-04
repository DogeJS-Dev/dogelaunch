/**
 * The Park's pricing, mirrored exactly from contracts/Park.sol (all divisions round down, like Solidity):
 *   x = VIRTUAL_DOGE + realDoge, y = reserveToken
 *   buy:  fee = dogeIn * FEE_BPS / 10000;   tokensOut = y * (dogeIn - fee) / (x + dogeIn - fee)
 *   sell: fee = tokensIn * (FEE_BPS - PROTOCOL_BPS) / 10000; gross = x * (tokensIn - fee) / (y + tokensIn - fee),
 *         reverts if gross > realDoge; dogeOut = gross - gross * PROTOCOL_BPS / 10000
 * PROTOCOL_BPS is the part of the fee set aside for DogeJS development (0 on the first testnet contract); on a buy
 * that part (dogeIn * PROTOCOL_BPS / 10000) does not go into the pool.
 * These give instant local quotes; the app still asks the contract's quote functions before sending.
 */

export const TOTAL_SUPPLY = 1_000_000_000n * 10n ** 18n;

export interface Market {
  virtualDoge: bigint;
  feeBps: bigint;
  /** The part of feeBps set aside for DogeJS development (missing or 0 on the first contract). */
  protocolBps?: bigint;
  /** DOGE (wei) charged per launch (missing or 0 on the first contract). */
  launchFee?: bigint;
}

export interface Reserves {
  realDoge: bigint;
  reserveToken: bigint;
}

export function buyOut(m: Market, p: Reserves, dogeIn: bigint): bigint {
  const net = dogeIn - (dogeIn * m.feeBps) / 10_000n;
  return (p.reserveToken * net) / (m.virtualDoge + p.realDoge + net);
}

/** DOGE out for a sell, or null where the contract would revert with ExceedsReserve. */
export function sellOut(m: Market, p: Reserves, tokensIn: bigint): bigint | null {
  const cut = m.protocolBps ?? 0n;
  const net = tokensIn - (tokensIn * (m.feeBps - cut)) / 10_000n;
  const gross = ((m.virtualDoge + p.realDoge) * net) / (p.reserveToken + net);
  return gross > p.realDoge ? null : gross - (gross * cut) / 10_000n;
}

/** tokenOut for a swap (sell a, buy b with the DOGE), or null where the sell would revert. */
export function swapOut(m: Market, a: Reserves, tokensIn: bigint, b: Reserves): bigint | null {
  const doge = sellOut(m, a, tokensIn);
  return doge === null ? null : buyOut(m, b, doge);
}

/** Reserves after a buy, as the contract stores them. */
export function afterBuy(m: Market, p: Reserves, dogeIn: bigint): Reserves {
  const out = buyOut(m, p, dogeIn);
  return { realDoge: p.realDoge + dogeIn - (dogeIn * (m.protocolBps ?? 0n)) / 10_000n, reserveToken: p.reserveToken - out };
}

/** Spot price in DOGE wei per WHOLE token (1e18 units), rounded down. */
export function priceWei(m: Market, p: Reserves): bigint {
  if (p.reserveToken === 0n) return 0n;
  return ((m.virtualDoge + p.realDoge) * 10n ** 18n) / p.reserveToken;
}

/** Spot price from a Trade event's reserves (after the trade). */
export function tradePriceWei(virtualDoge: bigint, realDoge: bigint, reserveToken: bigint): bigint {
  return reserveToken === 0n ? 0n : ((virtualDoge + realDoge) * 10n ** 18n) / reserveToken;
}

/**
 * How far the trade moves away from the spot price, in basis points, not counting the fee.
 * 0 for an empty trade. `kind` decides which reserves are used.
 */
export function impactBps(
  m: Market,
  kind: 'buy' | 'sell' | 'swap',
  amountIn: bigint,
  amountOut: bigint,
  a: Reserves,
  b?: Reserves,
): bigint {
  if (amountIn === 0n) return 0n;
  const keep = 10_000n - m.feeBps; // share left after one fee
  let ideal: bigint; // output at the spot price after fees, scaled by 1e4 per fee
  let scaledOut: bigint;
  if (kind === 'buy') {
    // ideal tokens = dogeIn * y / x
    ideal = amountIn * a.reserveToken * keep;
    scaledOut = amountOut * (m.virtualDoge + a.realDoge) * 10_000n;
  } else if (kind === 'sell') {
    ideal = amountIn * (m.virtualDoge + a.realDoge) * keep;
    scaledOut = amountOut * a.reserveToken * 10_000n;
  } else {
    if (!b) return 0n;
    // ideal = tokensIn * (xa / ya) * (yb / xb)
    ideal = amountIn * (m.virtualDoge + a.realDoge) * b.reserveToken * keep * keep;
    scaledOut = amountOut * a.reserveToken * (m.virtualDoge + b.realDoge) * 10_000n * 10_000n;
  }
  if (ideal === 0n) return 0n;
  const bps = 10_000n - (scaledOut * 10_000n) / ideal;
  return bps < 0n ? 0n : bps;
}

/** The least we accept: amount * (10000 - slippageBps) / 10000, rounded down. */
export function minWithSlippage(amount: bigint, slippageBps: bigint): bigint {
  return (amount * (10_000n - slippageBps)) / 10_000n;
}
