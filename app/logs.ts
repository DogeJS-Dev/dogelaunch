/**
 * Trade history from the Park's logs. Never asks for more than `logRange` blocks in one eth_getLogs.
 *  - Forward: one poller follows new blocks for every coin (Trade and Launched logs).
 *  - Recent: one walk back over the last 24 hours for every coin (list change, Trending).
 *  - Per coin: a walk back from the newest block to the coin's launchBlock, newest first, cached per coin.
 */
import { type Hex } from 'viem';
import { sortTrades, tradeKey, type Trade } from './candles';
import { cacheGet, cacheSet } from './idb';
import { addrTopic, decodeLaunched, decodeTrade, LAUNCHED_TOPIC, TRADE_TOPIC, type Park, type RawLog } from './park';
import { hexNum, toQty, type Rpc } from './rpc';

/** Block ranges [lo, hi] from `hi` down to `floor`, newest first, each at most `range` blocks. */
export function rangesBack(hi: number, floor: number, range: number): [number, number][] {
  const out: [number, number][] = [];
  for (let top = hi; top >= floor; top -= range) out.push([Math.max(floor, top - range + 1), top]);
  return out;
}

/** Block ranges from `lo` up to `hi`, oldest first, each at most `range` blocks. */
export function rangesForward(lo: number, hi: number, range: number): [number, number][] {
  const out: [number, number][] = [];
  for (let b = lo; b <= hi; b += range) out.push([b, Math.min(hi, b + range - 1)]);
  return out;
}

interface CoinHistory {
  trades: Map<string, Trade>;
  hi: number; // newest block covered (follows the forward poller)
  lo: number; // oldest block covered contiguously down from hi
  complete: boolean; // lo reached launchBlock
  running: boolean;
}

type Ser = [string, string, boolean, string, string, string, string, number, number, string, number];
const ser = (t: Trade): Ser => [t.token, t.trader, t.isBuy, t.doge.toString(), t.tokens.toString(), t.realDoge.toString(), t.reserveToken.toString(), t.block, t.logIndex, t.tx, t.ts];
const deser = (s: Ser): Trade => ({
  token: s[0],
  trader: s[1],
  isBuy: s[2],
  doge: BigInt(s[3]),
  tokens: BigInt(s[4]),
  realDoge: BigInt(s[5]),
  reserveToken: BigInt(s[6]),
  block: s[7],
  logIndex: s[8],
  tx: s[9],
  ts: s[10],
});

export class TradeBook {
  head = -1; // last block the forward poller has read
  recent = new Map<string, Trade>(); // every coin, last 24h and newer
  recentReady = false;
  private coins = new Map<string, CoinHistory>();
  private blockTs = new Map<number, number>();
  private listeners = new Set<(token: string | null) => void>();
  private cachePrefix = '';

  constructor(
    private rpc: Rpc,
    private park: Park,
    private range: number,
    private deployBlock: number,
  ) {}

  /** `token` is the coin that changed, or null for "many / the recent set". */
  on(fn: (token: string | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(token: string | null): void {
    for (const l of this.listeners) l(token);
  }

  /** Starts at the given block. The cache key includes the chain's first block hash, so a reset dev chain never reuses old data. */
  async start(latest: number): Promise<void> {
    const genesis = await this.rpc.call<{ hash: string } | null>('eth_getBlockByNumber', ['0x0', false]);
    this.cachePrefix = `${genesis?.hash ?? 'x'}:${this.park.address.toLowerCase()}:`;
    this.head = latest;
    void this.walkRecent(latest);
  }

  /** Fills in block timestamps the node did not put in the logs (batched, cached; blocks never change time). */
  private async fillTs(trades: Trade[]): Promise<void> {
    const need = [...new Set(trades.filter((t) => !t.ts && !this.blockTs.has(t.block)).map((t) => t.block))];
    if (need.length) {
      const rs = await this.rpc.batch(need.map((b) => ({ method: 'eth_getBlockByNumber', params: [toQty(b), false] })));
      rs.forEach((r, i) => {
        const ts = (r as { timestamp?: string } | null)?.timestamp;
        if (ts) this.blockTs.set(need[i]!, hexNum(ts));
      });
    }
    for (const t of trades) if (!t.ts) t.ts = this.blockTs.get(t.block) ?? 0;
    for (const t of trades) if (t.ts) this.blockTs.set(t.block, t.ts);
  }

  private async getTrades(lo: number, hi: number, token?: string): Promise<Trade[]> {
    const topics: (Hex | null)[] = token ? [TRADE_TOPIC, addrTopic(token)] : [TRADE_TOPIC];
    const logs = await this.park.logs(lo, hi, topics);
    const trades = logs.filter((l) => !l.removed).map(decodeTrade).filter((t): t is Trade => t !== null);
    await this.fillTs(trades);
    return trades.filter((t) => t.ts > 0);
  }

  private async blockTime(n: number): Promise<number> {
    const k = this.blockTs.get(n);
    if (k) return k;
    const b = await this.rpc.call<{ timestamp: string } | null>('eth_getBlockByNumber', [toQty(n), false]);
    const ts = b ? hexNum(b.timestamp) : 0;
    if (ts) this.blockTs.set(n, ts);
    return ts;
  }

  /** The last 24 hours for every coin, newest first, chunk by chunk. */
  private async walkRecent(from: number): Promise<void> {
    const dayAgo = Date.now() / 1000 - 86400;
    for (const [lo, hi] of rangesBack(from, this.deployBlock, this.range)) {
      let trades: Trade[] = [];
      for (let attempt = 0; ; attempt++) {
        try {
          trades = await this.getTrades(lo, hi);
          break;
        } catch {
          await sleep(Math.min(30000, 1000 * 2 ** attempt));
        }
      }
      for (const t of trades) this.recent.set(tradeKey(t), t);
      this.emit(null);
      let loTs = 0;
      try {
        loTs = await this.blockTime(lo);
      } catch {
        /* keep walking */
      }
      if (loTs && loTs < dayAgo) break;
    }
    this.recentReady = true;
    this.emit(null);
  }

  /** Reads new blocks up to `latest` for every coin. Returns true if a coin was launched. */
  async poll(latest: number): Promise<{ launched: boolean; traded: Set<string> }> {
    const traded = new Set<string>();
    let launched = false;
    if (latest <= this.head) return { launched, traded };
    for (const [lo, hi] of rangesForward(this.head + 1, latest, this.range)) {
      const logs: RawLog[] = await this.park.logs(lo, hi, [[TRADE_TOPIC, LAUNCHED_TOPIC]]);
      const trades: Trade[] = [];
      for (const l of logs) {
        if (l.removed) continue;
        if (l.topics[0] === LAUNCHED_TOPIC) launched = true;
        else {
          const t = decodeTrade(l);
          if (t) trades.push(t);
        }
      }
      await this.fillTs(trades);
      for (const t of trades) {
        this.recent.set(tradeKey(t), t);
        traded.add(t.token);
        const h = this.coins.get(t.token.toLowerCase());
        if (h) h.trades.set(tradeKey(t), t);
      }
      for (const h of this.coins.values()) if (h.hi >= lo - 1) h.hi = hi;
      this.head = hi;
    }
    for (const t of traded) this.emit(t);
    for (const t of traded) {
      const h = this.coins.get(t.toLowerCase());
      if (h && h.complete) void this.save(t.toLowerCase(), h);
    }
    return { launched, traded };
  }

  private byToken: Map<string, Trade[]> | null = null;
  private recentSize = -1;

  /** Every recent trade of one coin, oldest first (indexed per coin, rebuilt when new trades arrive). */
  recentOf(token: string): Trade[] {
    if (!this.byToken || this.recentSize !== this.recent.size) {
      const m = new Map<string, Trade[]>();
      for (const t of this.recent.values()) {
        const k = t.token.toLowerCase();
        const a = m.get(k);
        if (a) a.push(t);
        else m.set(k, [t]);
      }
      for (const a of m.values()) sortTrades(a);
      this.byToken = m;
      this.recentSize = this.recent.size;
    }
    return this.byToken.get(token.toLowerCase()) ?? [];
  }

  /** The coin's history so far, oldest first, and whether it is complete. */
  history(token: string): { trades: Trade[]; complete: boolean } {
    const h = this.coins.get(token.toLowerCase());
    if (!h) return { trades: [], complete: false };
    return { trades: sortTrades([...h.trades.values()]), complete: h.complete };
  }

  /** Starts (or resumes) loading a coin's full history: cache first, then newest first down to launchBlock. */
  async load(token: string, launchBlock: number): Promise<void> {
    const key = token.toLowerCase();
    let h = this.coins.get(key);
    if (h && (h.complete || h.running)) return;
    if (!h) {
      h = { trades: new Map(), hi: this.head, lo: this.head + 1, complete: false, running: false };
      this.coins.set(key, h);
      // Trades the 24h walk already has are a free head start, but they are not counted as covered blocks.
      for (const t of this.recentOf(token)) h.trades.set(tradeKey(t), t);
    }
    h.running = true;
    try {
      const gaps: [number, number][] = [];
      const cached = await cacheGet<{ lo: number; hi: number; trades: Ser[] }>(this.cachePrefix + key);
      if (cached && cached.hi <= h.hi && cached.lo >= launchBlock && h.lo > cached.hi) {
        for (const s of cached.trades) {
          const t = deser(s);
          h.trades.set(tradeKey(t), t);
        }
        if (cached.hi + 1 <= h.lo - 1) gaps.push([cached.hi + 1, h.lo - 1]);
        this.emit(token);
        // after the gap above is filled, coverage is contiguous down to cached.lo
        await this.walk(token, h, gaps, launchBlock);
        h.lo = Math.min(h.lo, cached.lo);
        if (h.lo <= launchBlock) h.complete = true;
        await this.save(key, h);
        this.emit(token);
      }
      if (!h.complete) {
        await this.walk(token, h, [[launchBlock, h.lo - 1]], launchBlock);
        h.complete = true;
        await this.save(key, h);
        this.emit(token);
      }
    } finally {
      h.running = false;
    }
  }

  private async walk(token: string, h: CoinHistory, segs: [number, number][], launchBlock: number): Promise<void> {
    for (const [segLo, segHi] of segs) {
      for (const [lo, hi] of rangesBack(segHi, Math.max(segLo, launchBlock), this.range)) {
        let trades: Trade[] = [];
        for (let attempt = 0; ; attempt++) {
          try {
            trades = await this.getTrades(lo, hi, token);
            break;
          } catch {
            await sleep(Math.min(30000, 1000 * 2 ** attempt));
          }
        }
        for (const t of trades) h.trades.set(tradeKey(t), t);
        if (lo < h.lo) h.lo = lo;
        this.emit(token);
      }
    }
  }

  private async save(key: string, h: CoinHistory): Promise<void> {
    if (!this.cachePrefix || h.lo > h.hi) return;
    const trades = [...h.trades.values()].filter((t) => t.block >= h.lo && t.block <= h.hi).map(ser);
    await cacheSet(this.cachePrefix + key, { lo: h.lo, hi: h.hi, trades });
  }

  /** Launch metadata (description, picture) from the coin's Launched log, cached. */
  async launchMeta(token: string, launchBlock: number): Promise<{ description: string; image: Uint8Array } | null> {
    const key = this.cachePrefix + 'meta:' + token.toLowerCase();
    const c = await cacheGet<{ description: string; image: Uint8Array }>(key);
    if (c) return c;
    const logs = await this.park.logs(launchBlock, launchBlock, [LAUNCHED_TOPIC, addrTopic(token)]);
    for (const l of logs) {
      const d = decodeLaunched(l);
      if (d && d.token.toLowerCase() === token.toLowerCase()) {
        const v = { description: d.description, image: d.image };
        await cacheSet(key, v);
        return v;
      }
    }
    return null;
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
