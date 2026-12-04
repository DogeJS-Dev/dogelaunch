/** Gas, fees, sending and waiting. Works for both wallets: the built-in one signs here, an external one signs itself. */
import type { Hex } from 'viem';
import { hexBig, hexNum, Rpc, RpcError, toQty } from './rpc';
import { sleep } from './logs';

export interface TxReq {
  to: string | null; // null = contract creation
  data: Hex;
  value: bigint;
}

export type Fees =
  | { type: 'eip1559'; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; perGas: bigint }
  | { type: 'legacy'; gasPrice: bigint; perGas: bigint };

/** EIP-1559 when the node answers eth_maxPriorityFeePerGas and has a base fee, else the legacy gas price. */
export async function feeData(rpc: Rpc): Promise<Fees> {
  try {
    const [prioHex, block] = await Promise.all([
      rpc.call<string>('eth_maxPriorityFeePerGas'),
      rpc.call<{ baseFeePerGas?: string } | null>('eth_getBlockByNumber', ['latest', false]),
    ]);
    if (block?.baseFeePerGas) {
      const base = hexBig(block.baseFeePerGas);
      const prio = hexBig(prioHex);
      return { type: 'eip1559', maxFeePerGas: base * 2n + prio, maxPriorityFeePerGas: prio, perGas: base + prio };
    }
  } catch (e) {
    if (e instanceof RpcError && e.code === -1) throw e;
  }
  const gp = hexBig(await rpc.call<string>('eth_gasPrice'));
  return { type: 'legacy', gasPrice: gp, perGas: gp };
}

/** eth_estimateGas x 1.25 (rounded up). Throws the node's error (a revert explains itself through plainError). */
export async function estimateGas(rpc: Rpc, from: string, req: TxReq): Promise<bigint> {
  const params: Record<string, string> = { from, data: req.data, value: toQty(req.value) };
  if (req.to) params['to'] = req.to;
  const g = hexBig(await rpc.call<string>('eth_estimateGas', [params]));
  return (g * 125n + 99n) / 100n;
}

export interface Receipt {
  status: 'success' | 'reverted';
  blockNumber: number;
  contractAddress: string | null;
  logs: { address: string; topics: Hex[]; data: Hex; blockNumber: string; transactionHash: string; logIndex: string }[];
  gasUsed: bigint;
}

/** Polls for the receipt; null if it is still not mined after `timeoutMs`. */
export async function waitReceipt(rpc: Rpc, hash: string, timeoutMs = 180000): Promise<Receipt | null> {
  const end = Date.now() + timeoutMs;
  let wait = 700;
  while (Date.now() < end) {
    try {
      const r = await rpc.call<Record<string, unknown> | null>('eth_getTransactionReceipt', [hash]);
      if (r) {
        return {
          status: hexNum(r['status']) === 1 ? 'success' : 'reverted',
          blockNumber: hexNum(r['blockNumber']),
          contractAddress: (r['contractAddress'] as string | null) ?? null,
          logs: (r['logs'] as Receipt['logs']) ?? [],
          gasUsed: hexBig(r['gasUsed']),
        };
      }
    } catch {
      /* keep polling */
    }
    await sleep(wait);
    wait = Math.min(3000, wait * 1.5);
  }
  return null;
}

/** Bytes a signed transaction adds around its call data (nonce, fees, gas, to, value, signature), roughly. */
const ENVELOPE_BYTES = 112;

/**
 * DogeOS (like other rollups) charges a second fee for the bytes a transaction takes up on Dogecoin. It is often much
 * larger than the gas fee, and it grows quickly with size (a coin picture is most of a launch's cost). The network's
 * oracle contract prices it: getL1Fee(bytes). Returns 0 when no oracle is configured (the local dev chain).
 * `dataBytes` is the length of the call data; the estimate prices that many bytes plus the envelope.
 */
export async function l1DataFee(rpc: Rpc, oracle: string, dataBytes: number): Promise<bigint> {
  if (!oracle) return 0n;
  const n = Math.max(0, Math.floor(dataBytes)) + ENVELOPE_BYTES;
  // bytes that do not compress, so the estimate is not too low
  let body = '';
  for (let i = 0; i < n; i++) body += (((i * 131 + 89) ^ (i >> 3)) & 255).toString(16).padStart(2, '0');
  const pad = '0'.repeat(((32 - (n % 32)) % 32) * 2);
  const data = '0x49948e0e' + (32).toString(16).padStart(64, '0') + n.toString(16).padStart(64, '0') + body + pad; // getL1Fee(bytes)
  return hexBig(await rpc.call<string>('eth_call', [{ to: oracle, data }, 'latest']));
}
