/** Every transaction the app makes: confirm sheet, sign, send, toast, wait, refresh. */
import { decodeEventLog, encodeDeployData, getAddress, type Hex } from 'viem';
import { parkAbi, parkBytecode } from '../../src/abi';
import { formatAmount, formatExact } from '../money';
import { encPark, encToken, plainError } from '../park';
import { minWithSlippage } from '../quote';
import { addrTail, shortAddr } from '../text';
import { waitReceipt, type Receipt, type TxReq } from '../tx';
import { TypedDataRefused, type PermitSig } from '../wallet';
import { confirmSheet, type ConfirmRow } from './confirm';
import type { Coin, State } from './state';
import { party } from './launchshow';
import { toast } from './toast';

/** Gas guesses for the fee line when the real estimate needs a signature first (from the contract README, plus room). */
const GAS_GUESS = { sellWithPermit: 140_000n, swapWithPermit: 190_000n };

export const MINUTES_10 = 600;

function deadline(state: State): bigint {
  return BigInt(state.now() + MINUTES_10);
}

function txLink(state: State, hash: string): { href: string; label: string } | null {
  return state.cfg.explorer ? { href: `${state.cfg.explorer.replace(/\/+$/, '')}/tx/${hash}`, label: 'View on the block explorer' } : null;
}

let refreshHook: () => void = () => {};
export function onTxDone(fn: () => void): void {
  refreshHook = fn;
}

/** Signs and sends one request, then follows it in a toast. Returns the receipt (null if it failed or got stuck). */
/** The explorer link of the last transaction that went through (for the launch show). */
export let lastTxLink: { href: string; label: string } | null = null;

export interface Party {
  title: string;
  text: string;
  picUrl?: string | null;
}

export async function run(state: State, what: string, req: TxReq, gas: bigint | null, celebrate?: Party): Promise<Receipt | null> {
  const t = toast('pending', `${what}: waiting for your wallet…`);
  let hash: Hex;
  try {
    const g = gas ?? (await state.wallets.estimate(req));
    hash = await state.wallets.send(req, g);
  } catch (e) {
    t.set('fail', `${what}: ${plainError(e)}`);
    return null;
  }
  t.set('pending', `${what}: sent, waiting for the network…`, txLink(state, hash));
  const r = await waitReceipt(state.rpc, hash);
  if (!r) {
    t.set('fail', `${what}: still not confirmed. It may go through later.`, txLink(state, hash));
    return null;
  }
  if (r.status !== 'success') {
    t.set('fail', `${what}: the network did not accept it. Nothing was spent except the network fee.`, txLink(state, hash));
    refreshHook();
    return null;
  }
  t.set('ok', `${what}: done. Such wow.`, txLink(state, hash));
  lastTxLink = txLink(state, hash);
  refreshHook();
  if (celebrate) party({ ...celebrate, link: lastTxLink });
  return r;
}

const coinSub = (c: Coin) => `coin ${shortAddr(c.token)}`;
const amt = (v: bigint) => formatAmount(v, { frac: 6, sig: 6 });

// ---------------------------------------------------------------- swap

export type Side = { kind: 'doge' } | { kind: 'coin'; coin: Coin };

export interface SwapPlan {
  from: Side;
  to: Side;
  amountIn: bigint;
  quoteOut: bigint; // from the contract
  slippageBps: bigint;
}

export async function doSwap(state: State, p: SwapPlan): Promise<boolean> {
  const owner = state.wallets.address;
  if (!owner) return false;
  const minOut = minWithSlippage(p.quoteOut, p.slippageBps);
  const fromLabel = p.from.kind === 'doge' ? 'DOGE' : p.from.coin.dSymbol;
  const toLabel = p.to.kind === 'doge' ? 'DOGE' : p.to.coin.dSymbol;
  const rows: ConfirmRow[] = [
    { label: 'You pay', value: `${formatExact(p.amountIn)} ${fromLabel}`, sub: p.from.kind === 'coin' ? coinSub(p.from.coin) : undefined, tone: 'out' },
    { label: 'You get at least', value: `${amt(minOut)} ${toLabel}`, sub: p.to.kind === 'coin' ? coinSub(p.to.coin) : `about ${amt(p.quoteOut)} DOGE`, tone: 'in' },
  ];
  if (p.to.kind === 'coin') rows[1]!.sub = `about ${amt(p.quoteOut)} · ${coinSub(p.to.coin)}`;
  const what = `Swap ${amt(p.amountIn)} ${fromLabel} for ${toLabel}`;
  const gotCoin = p.to.kind === 'coin' ? p.to.coin : p.from.kind === 'coin' ? p.from.coin : null;
  const swapParty: Party = {
    title: 'Swap done!',
    text: `You paid ${amt(p.amountIn)} ${fromLabel} and got about ${amt(p.quoteOut)} ${toLabel}.`,
    picUrl: gotCoin ? (state.meta.get(gotCoin.token.toLowerCase())?.url ?? null) : null,
  };

  // DOGE -> coin: buy
  if (p.from.kind === 'doge' && p.to.kind === 'coin') {
    const req: TxReq = { to: state.park.address, data: encPark('buy', [p.to.coin.token, minOut, deadline(state)]), value: p.amountIn };
    const ok = await confirmSheet(state, { title: 'Swap', rows, action: 'Swap now', gas: () => state.wallets.estimate(req), dataBytes: (req.data.length - 2) / 2,});
    if (!ok) return false;
    // rebuild with a fresh deadline: the sheet may have been open a while
    req.data = encPark('buy', [p.to.coin.token, minOut, deadline(state)]);
    return (await run(state, what, req, ok.gas, swapParty)) !== null;
  }

  // coin -> DOGE or coin -> coin: allowance, or a permit for exactly tokensIn
  if (p.from.kind !== 'coin') return false;
  const tokenIn = p.from.coin;
  const st = await state.park.permitState(tokenIn.token, owner);
  if (st.balance < p.amountIn) {
    toast('fail', `Not enough ${tokenIn.dSymbol} in this wallet.`);
    return false;
  }
  const isSell = p.to.kind === 'doge';
  const tokenOut = p.to.kind === 'coin' ? p.to.coin.token : null;
  const plainReq = (): TxReq => ({
    to: state.park.address,
    data: isSell ? encPark('sell', [tokenIn.token, p.amountIn, minOut, deadline(state)]) : encPark('swap', [tokenIn.token, p.amountIn, tokenOut, minOut, deadline(state)]),
    value: 0n,
  });
  if (st.allowance >= p.amountIn) {
    const ok = await confirmSheet(state, { title: 'Swap', rows, action: 'Swap now', gas: () => state.wallets.estimate(plainReq()), dataBytes: (plainReq().data.length - 2) / 2,});
    if (!ok) return false;
    return (await run(state, what, plainReq(), ok.gas, swapParty)) !== null;
  }
  const external = state.wallets.mode === 'external';
  const ok = await confirmSheet(state, {
    title: 'Swap',
    rows,
    note: external ? 'Your wallet will ask you to sign a permission for exactly this amount, then to send the swap.' : undefined,
    action: 'Swap now',
    gas: async () => (isSell ? GAS_GUESS.sellWithPermit : GAS_GUESS.swapWithPermit),
  });
  if (!ok) return false;
  const dl = deadline(state);
  let sig: PermitSig;
  try {
    sig = await state.wallets.signPermit(
      { token: tokenIn.token, tokenName: tokenIn.name, owner, spender: state.park.address, value: p.amountIn, nonce: st.nonce, deadline: dl, chainId: state.cfg.chainId },
      st.domainSeparator,
    );
  } catch (e) {
    if (e instanceof TypedDataRefused) {
      // The wallet cannot sign permits: approve exactly this amount, then the plain sell/swap.
      toast('info', 'Your wallet cannot sign permits, so it will ask twice: first to allow this amount, then to swap.');
      const approve: TxReq = { to: tokenIn.token, data: encToken('approve', [state.park.address, p.amountIn]), value: 0n };
      if (!(await run(state, `Allow ${amt(p.amountIn)} ${tokenIn.dSymbol}`, approve, null))) return false;
      return (await run(state, what, plainReq(), null, swapParty)) !== null;
    }
    toast('fail', `${what}: ${plainError(e)}`);
    return false;
  }
  const req: TxReq = {
    to: state.park.address,
    data: isSell
      ? encPark('sellWithPermit', [tokenIn.token, p.amountIn, minOut, dl, dl, sig.v, sig.r, sig.s])
      : encPark('swapWithPermit', [tokenIn.token, p.amountIn, tokenOut, minOut, dl, dl, sig.v, sig.r, sig.s]),
    value: 0n,
  };
  return (await run(state, what, req, null, swapParty)) !== null;
}

// ---------------------------------------------------------------- launch

export interface LaunchPlan {
  name: string;
  symbol: string;
  description: string;
  image: Uint8Array;
  buy: bigint;
  minOut: bigint;
}

/** Returns the new coin's address after confirmation, or null. */
export async function doLaunch(state: State, p: LaunchPlan, displaySymbol: string, onConfirmed?: () => void): Promise<string | null> {
  const req: TxReq = {
    to: state.park.address,
    data: encPark('launch', [p.name, p.symbol, p.description, ('0x' + [...p.image].map((b) => b.toString(16).padStart(2, '0')).join('')) as Hex, p.minOut]),
    value: p.buy + (state.market.launchFee ?? 0n),
  };
  const rows: ConfirmRow[] = [{ label: 'You launch', value: displaySymbol, sub: '1,000,000,000 coins, all in the pool' }];
  if ((state.market.launchFee ?? 0n) > 0n) rows.push({ label: 'Listing fee', value: `${formatExact(state.market.launchFee!)} DOGE`, sub: 'keeps spam out · goes to DogeJS development', tone: 'out' });
  if (p.buy > 0n) {
    rows.push({ label: 'You buy with', value: `${formatExact(p.buy)} DOGE`, tone: 'out' });
    rows.push({ label: 'You get at least', value: `${amt(p.minOut)} ${displaySymbol}`, tone: 'in' });
  }
  const ok = await confirmSheet(state, { title: `Launch ${displaySymbol}`, rows, action: `Launch ${displaySymbol}`, gas: () => state.wallets.estimate(req), dataBytes: (req.data.length - 2) / 2,});
  if (!ok) return null;
  onConfirmed?.(); // the launch show takes over the screen while the network works
  const r = await run(state, `Launch ${displaySymbol}`, req, ok.gas);
  if (!r) return null;
  for (const l of r.logs) {
    if (l.address.toLowerCase() !== state.park.address.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: parkAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      if (d.eventName === 'Launched') return getAddress((d.args as unknown as { token: string }).token);
    } catch {
      /* another event */
    }
  }
  return null;
}

// ---------------------------------------------------------------- send

export async function doSend(state: State, what: { coin: Coin | null; amount: bigint; to: string }): Promise<boolean> {
  const sym = what.coin ? what.coin.dSymbol : 'DOGE';
  const req: TxReq = what.coin
    ? { to: what.coin.token, data: encToken('transfer', [what.to, what.amount]), value: 0n }
    : { to: what.to, data: '0x', value: what.amount };
  const rows: ConfirmRow[] = [
    { label: 'You send', value: `${formatExact(what.amount)} ${sym}`, sub: what.coin ? coinSub(what.coin) : undefined, tone: 'out' },
    { label: 'To', value: what.to, tone: 'in' },
  ];
  const ok = await confirmSheet(state, { title: `Send ${sym}`, rows, note: 'Check the address: coins sent to a wrong address cannot be brought back.', action: `Send ${sym}`, gas: () => state.wallets.estimate(req), dataBytes: (req.data.length - 2) / 2,});
  if (!ok) return false;
  return (await run(state, `Send ${amt(what.amount)} ${sym} to ${shortAddr(what.to)}`, req, ok.gas)) !== null;
}

// ---------------------------------------------------------------- deploy (setup route)

export async function doDeploy(state: State, virtualDoge: bigint, feeBps: bigint, protocolBps: bigint, launchFee: bigint, feeTo: string): Promise<{ address: string; block: number } | null> {
  const data = encodeDeployData({ abi: parkAbi, bytecode: parkBytecode as Hex, args: [virtualDoge, feeBps, protocolBps, launchFee, feeTo as Hex] });
  const req: TxReq = { to: null, data, value: 0n };
  const ok = await confirmSheet(state, {
    title: 'Deploy DogeLaunch',
    rows: [
      { label: 'Starting DOGE reserve', value: `${formatExact(virtualDoge)} DOGE`, sub: 'VIRTUAL_DOGE (virtual, nobody pays it)' },
      { label: 'Fee on each trade', value: `${Number(feeBps) / 100}%`, sub: `${Number(feeBps - protocolBps) / 100}% stays in each pool, ${Number(protocolBps) / 100}% is set aside` },
      { label: 'Listing fee', value: `${formatExact(launchFee)} DOGE`, sub: 'per launch, set aside' },
      { label: 'Set aside for', value: shortAddr(feeTo), sub: feeTo },
    ],
    note: 'This makes a new Park contract. Nobody can change it afterwards.',
    action: 'Deploy',
    gas: () => state.wallets.estimate(req), dataBytes: (req.data.length - 2) / 2,
  });
  if (!ok) return null;
  const r = await run(state, 'Deploy DogeLaunch', req, ok.gas);
  if (!r || !r.contractAddress) return null;
  return { address: getAddress(r.contractAddress), block: r.blockNumber };
}

export { addrTail };
