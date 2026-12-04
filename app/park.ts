/** Reads from the Park and its tokens, and the Park's logs. All encoding and decoding by viem. */
import { decodeErrorResult, decodeEventLog, decodeFunctionResult, encodeEventTopics, encodeFunctionData, getAddress, type Hex } from 'viem';
import { parkAbi, parkTokenAbi } from '../src/abi';
import type { Trade } from './candles';
import type { Market } from './quote';
import { all, hexBig, hexNum, Rpc, RpcError, toQty, type Call } from './rpc';

export interface Info {
  token: string;
  creator: string;
  name: string; // raw, untrusted
  symbol: string; // raw, untrusted
  launchedAt: number;
  launchBlock: number;
  realDoge: bigint;
  reserveToken: bigint;
  volumeDoge: bigint;
  trades: number;
  lastTradeAt: number;
  index: number;
}

export interface LaunchMeta {
  description: string; // raw, untrusted
  image: Uint8Array; // raw, untrusted (checked before showing)
}

export const TRADE_TOPIC = encodeEventTopics({ abi: parkAbi, eventName: 'Trade' })[0] as Hex;
export const LAUNCHED_TOPIC = encodeEventTopics({ abi: parkAbi, eventName: 'Launched' })[0] as Hex;

type ParkFn = Parameters<typeof encodeFunctionData<typeof parkAbi>>[0]['functionName'];
type TokenFn = Parameters<typeof encodeFunctionData<typeof parkTokenAbi>>[0]['functionName'];

export const encPark = (functionName: ParkFn, args: readonly unknown[] = []): Hex =>
  encodeFunctionData({ abi: parkAbi, functionName, args } as never);
export const encToken = (functionName: TokenFn, args: readonly unknown[] = []): Hex =>
  encodeFunctionData({ abi: parkTokenAbi, functionName, args } as never);
export const decPark = (functionName: ParkFn, data: unknown): unknown => decodeFunctionResult({ abi: parkAbi, functionName, data: data as Hex } as never);
const decToken = (functionName: TokenFn, data: unknown): unknown => decodeFunctionResult({ abi: parkTokenAbi, functionName, data: data as Hex } as never);

const callOf = (to: string, data: Hex): Call => ({ method: 'eth_call', params: [{ to, data }, 'latest'] });

const ERRORS: Record<string, string> = {
  Slippage: 'The price moved more than your slippage setting allows. Try again, or allow a bit more slippage.',
  Expired: 'This took too long and expired. Please try again.',
  ZeroAmount: 'Enter an amount above zero.',
  ZeroOutput: 'That amount is too small to trade.',
  ExceedsReserve: 'That is more than this pool can pay out.',
  UnknownToken: 'This coin is not from this launchpad.',
  SameToken: 'Pick two different coins.',
  BadName: 'The name is not allowed.',
  BadSymbol: 'The ticker is not allowed.',
  DescriptionTooLong: 'The description is too long.',
  ImageTooLarge: 'The picture is too large.',
  InsufficientBalance: 'Not enough coins in this wallet.',
  InsufficientAllowance: 'The launchpad was not allowed to take these coins. Please try again.',
  InvalidReceiver: 'Coins cannot be sent to that address.',
  InvalidSignature: 'The signature was not accepted.',
  PermitExpired: 'The signature expired. Please try again.',
  TransferFailed: 'Sending DOGE to this address failed.',
  BadFee: 'The fee must be 0 to 300 basis points.',
  BadVirtualDoge: 'The starting DOGE reserve must be above zero.',
};

/** A plain sentence for a revert, from its data (custom errors of the Park or a token). */
export function revertReason(data: unknown): string | null {
  const hex = typeof data === 'string' ? data : typeof (data as { data?: unknown })?.data === 'string' ? (data as { data: string }).data : null;
  if (!hex || !/^0x[0-9a-fA-F]{8}/.test(hex)) return null;
  for (const abi of [parkAbi, parkTokenAbi]) {
    try {
      const d = decodeErrorResult({ abi, data: hex as Hex });
      return ERRORS[d.errorName] ?? d.errorName;
    } catch {
      /* not this one */
    }
  }
  return null;
}

/** A plain message for any error from the network or a wallet. */
export function plainError(e: unknown): string {
  if (e instanceof RpcError) {
    const r = revertReason(e.data);
    if (r) return r;
    if (/insufficient funds/i.test(e.message)) return 'Not enough DOGE to pay for this and the network fee.';
    if (/nonce too low|already known/i.test(e.message)) return 'This wallet just sent something else. Please try again.';
    if (e.code === -1) return 'The network is not answering. Please try again in a moment.';
    return 'The network refused this: ' + e.message.slice(0, 140);
  }
  const o = e as { code?: number; message?: string; data?: unknown };
  if (o && (o.code === 4001 || /reject|denied|cancel/i.test(String(o.message)))) return 'You cancelled it in your wallet.';
  const r = revertReason(o?.data);
  if (r) return r;
  return String(o?.message ?? e).slice(0, 160);
}

export class Park {
  constructor(
    public rpc: Rpc,
    public address: string,
  ) {}

  async market(): Promise<Market & { totalSupply: bigint }> {
    const [v, f] = all<[string, string]>(await this.rpc.batch([callOf(this.address, encPark('VIRTUAL_DOGE')), callOf(this.address, encPark('FEE_BPS'))]));
    // The fee share and the launch fee exist only on the newer contract; the first one answers neither (so: 0).
    let protocolBps = 0n;
    let launchFee = 0n;
    try {
      const [p, l] = all<[string, string]>(await this.rpc.batch([callOf(this.address, encPark('PROTOCOL_BPS')), callOf(this.address, encPark('LAUNCH_FEE'))]));
      protocolBps = decPark('PROTOCOL_BPS', p) as bigint;
      launchFee = decPark('LAUNCH_FEE', l) as bigint;
    } catch {
      /* the first contract */
    }
    return { virtualDoge: decPark('VIRTUAL_DOGE', v) as bigint, feeBps: decPark('FEE_BPS', f) as bigint, protocolBps, launchFee, totalSupply: 1_000_000_000n * 10n ** 18n };
  }

  /** Every coin, oldest first, read with list() in pages (one JSON-RPC batch). */
  async listAll(pageSize = 50): Promise<Info[]> {
    const countHex = await this.rpc.call('eth_call', [{ to: this.address, data: encPark('tokenCount') }, 'latest']);
    const count = Number(decPark('tokenCount', countHex) as bigint);
    const calls: Call[] = [];
    for (let s = 0; s < count; s += pageSize) calls.push(callOf(this.address, encPark('list', [BigInt(s), BigInt(pageSize)])));
    const pages = all<string[]>(await this.rpc.batch(calls));
    const out: Info[] = [];
    for (const p of pages) {
      for (const r of decPark('list', p) as readonly Record<string, unknown>[]) {
        out.push({
          token: getAddress(r['token'] as string),
          creator: getAddress(r['creator'] as string),
          name: String(r['name']),
          symbol: String(r['symbol']),
          launchedAt: Number(r['launchedAt']),
          launchBlock: Number(r['launchBlock']),
          realDoge: r['realDoge'] as bigint,
          reserveToken: r['reserveToken'] as bigint,
          volumeDoge: r['volumeDoge'] as bigint,
          trades: Number(r['trades']),
          lastTradeAt: Number(r['lastTradeAt']),
          index: out.length,
        });
      }
    }
    return out;
  }

  async quoteBuy(token: string, dogeIn: bigint): Promise<bigint> {
    return decPark('quoteBuy', await this.rpc.call('eth_call', [{ to: this.address, data: encPark('quoteBuy', [token, dogeIn]) }, 'latest'])) as bigint;
  }

  async quoteSell(token: string, tokensIn: bigint): Promise<bigint> {
    return decPark('quoteSell', await this.rpc.call('eth_call', [{ to: this.address, data: encPark('quoteSell', [token, tokensIn]) }, 'latest'])) as bigint;
  }

  async quoteSwap(tokenIn: string, tokensIn: bigint, tokenOut: string): Promise<bigint> {
    return decPark('quoteSwap', await this.rpc.call('eth_call', [{ to: this.address, data: encPark('quoteSwap', [tokenIn, tokensIn, tokenOut]) }, 'latest'])) as bigint;
  }

  /** DOGE balance and every listed coin's balance for `owner`. */
  async balances(owner: string, tokens: string[]): Promise<{ doge: bigint; coins: Map<string, bigint> }> {
    const calls: Call[] = [{ method: 'eth_getBalance', params: [owner, 'latest'] }, ...tokens.map((t) => callOf(t, encToken('balanceOf', [owner])))];
    const rs = all<string[]>(await this.rpc.batch(calls));
    const coins = new Map<string, bigint>();
    tokens.forEach((t, i) => coins.set(t, decToken('balanceOf', rs[i + 1]) as bigint));
    return { doge: hexBig(rs[0]), coins };
  }

  /** What a permit needs: current allowance to the Park, nonce, and the token's domain separator. */
  async permitState(token: string, owner: string): Promise<{ allowance: bigint; nonce: bigint; domainSeparator: Hex; balance: bigint }> {
    const rs = all<string[]>(
      await this.rpc.batch([
        callOf(token, encToken('allowance', [owner, this.address])),
        callOf(token, encToken('nonces', [owner])),
        callOf(token, encToken('DOMAIN_SEPARATOR')),
        callOf(token, encToken('balanceOf', [owner])),
      ]),
    );
    return {
      allowance: decToken('allowance', rs[0]) as bigint,
      nonce: decToken('nonces', rs[1]) as bigint,
      domainSeparator: decToken('DOMAIN_SEPARATOR', rs[2]) as Hex,
      balance: decToken('balanceOf', rs[3]) as bigint,
    };
  }

  /** eth_getLogs for this Park; the caller keeps every range within logRange. */
  async logs(fromBlock: number, toBlock: number, topics: (Hex | Hex[] | null)[]): Promise<RawLog[]> {
    return this.rpc.call<RawLog[]>('eth_getLogs', [{ address: this.address, fromBlock: toQty(fromBlock), toBlock: toQty(toBlock), topics }]);
  }
}

export interface RawLog {
  address: string;
  topics: Hex[];
  data: Hex;
  blockNumber: string;
  blockHash?: string;
  transactionHash: string;
  logIndex: string;
  blockTimestamp?: string;
  removed?: boolean;
}

/** A Trade log as a Trade (ts filled in later when the node did not include it). */
export function decodeTrade(l: RawLog): Trade | null {
  try {
    const d = decodeEventLog({ abi: parkAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
    if (d.eventName !== 'Trade') return null;
    const a = d.args as unknown as Record<string, unknown>;
    return {
      token: getAddress(a['token'] as string),
      trader: getAddress(a['trader'] as string),
      isBuy: Boolean(a['isBuy']),
      doge: a['dogeAmount'] as bigint,
      tokens: a['tokenAmount'] as bigint,
      realDoge: a['realDoge'] as bigint,
      reserveToken: a['reserveToken'] as bigint,
      block: hexNum(l.blockNumber),
      logIndex: hexNum(l.logIndex),
      tx: l.transactionHash,
      ts: l.blockTimestamp ? hexNum(l.blockTimestamp) : 0,
    };
  } catch {
    return null;
  }
}

export function decodeLaunched(l: RawLog): (LaunchMeta & { token: string; creator: string; name: string; symbol: string }) | null {
  try {
    const d = decodeEventLog({ abi: parkAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
    if (d.eventName !== 'Launched') return null;
    const a = d.args as unknown as Record<string, unknown>;
    const img = a['image'] as Hex;
    return {
      token: getAddress(a['token'] as string),
      creator: getAddress(a['creator'] as string),
      name: String(a['name']),
      symbol: String(a['symbol']),
      description: String(a['description']),
      image: hexToU8(img),
    };
  } catch {
    return null;
  }
}

function hexToU8(h: string): Uint8Array {
  const s = h.startsWith('0x') ? h.slice(2) : h;
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

/** Token address as a 32-byte topic. */
export const addrTopic = (a: string): Hex => ('0x' + a.slice(2).toLowerCase().padStart(64, '0')) as Hex;
