/** The app's shared state and a tiny event bus. */
import type { Config } from '../config';
import { windowStats } from '../candles';
import type { TradeBook } from '../logs';
import { changeBps } from '../money';
import type { Info, Park } from '../park';
import { priceWei, type Market } from '../quote';
import type { Rpc } from '../rpc';
import { cleanMultiline, cleanText, lookAlikes } from '../text';
import { sniffImage } from '../image';
import type { Wallets } from '../wallet';

export interface Coin extends Info {
  dName: string; // cleaned for display
  dSymbol: string;
  price: bigint; // DOGE wei per whole token
}

export interface Meta {
  description: string; // cleaned
  url: string | null; // object URL of a checked PNG/JPEG/WebP, or null
}

type Ev = 'coins' | 'select' | 'meta' | 'balances' | 'trades' | 'wallet' | 'status' | 'view';

export class State {
  market: Market = { virtualDoge: 0n, feeBps: 0n };
  coins: Coin[] = [];
  byAddr = new Map<string, Coin>();
  look = new Set<string>();
  selected: string | null = null;
  meta = new Map<string, Meta | null>();
  balances: { doge: bigint; coins: Map<string, bigint>; owner: string } | null = null;
  chainTime = 0; // newest block's timestamp
  latest = 0;
  loaded = false;
  private subs = new Map<Ev, Set<(arg?: string) => void>>();
  private metaQueue: string[] = [];
  private metaBusy = 0;

  constructor(
    public cfg: Config,
    public rpc: Rpc,
    public park: Park,
    public book: TradeBook,
    public wallets: Wallets,
  ) {}

  on(ev: Ev, fn: (arg?: string) => void): void {
    if (!this.subs.has(ev)) this.subs.set(ev, new Set());
    this.subs.get(ev)!.add(fn);
  }

  emit(ev: Ev, arg?: string): void {
    for (const f of this.subs.get(ev) ?? []) f(arg);
  }

  now(): number {
    return Math.max(Math.floor(Date.now() / 1000), this.chainTime);
  }

  setCoins(all: Info[]): void {
    // Coins the site owner has hidden (config.js) are left out everywhere on this page. They still exist on the network.
    const hidden = new Set(this.cfg.hidden);
    const list = hidden.size ? all.filter((i) => !hidden.has(i.token.toLowerCase())) : all;
    this.coins = list.map((i) => ({
      ...i,
      dName: cleanText(i.name, 64) || '(no name)',
      dSymbol: cleanText(i.symbol, 20) || '?',
      price: priceWei(this.market, i),
    }));
    this.byAddr = new Map(this.coins.map((c) => [c.token.toLowerCase(), c]));
    this.look = lookAlikes(this.coins.map((c) => ({ token: c.token, name: c.name, symbol: c.symbol, index: c.index })));
    this.loaded = true;
    for (const c of this.coins) if (!this.meta.has(c.token.toLowerCase())) this.queueMeta(c.token);
    this.emit('coins');
  }

  coin(addr: string | null | undefined): Coin | undefined {
    return addr ? this.byAddr.get(addr.toLowerCase()) : undefined;
  }

  /** 24h (or since launch) change in basis points, or null while the recent trades are loading. */
  change(c: Coin): bigint | null {
    const trades = this.book.recentOf(c.token);
    const s = windowStats(trades, this.market.virtualDoge, this.now());
    if (s.openWei === null) return this.book.recentReady || c.trades === 0 ? 0n : null;
    return changeBps(s.openWei, c.price);
  }

  activity(c: Coin): { trades: number; volume: bigint } {
    const s = windowStats(this.book.recentOf(c.token), this.market.virtualDoge, this.now());
    return { trades: s.tradesHour, volume: s.volumeHour };
  }

  // ---------------------------------------------------------------- pictures and descriptions

  queueMeta(token: string): void {
    const k = token.toLowerCase();
    if (this.meta.has(k) || this.metaQueue.includes(k)) return;
    this.metaQueue.push(k);
    this.drain();
  }

  /** Puts a coin at the front of the queue (the one being looked at). */
  urgentMeta(token: string): void {
    const k = token.toLowerCase();
    if (this.meta.has(k)) return;
    this.metaQueue = [k, ...this.metaQueue.filter((x) => x !== k)];
    this.drain();
  }

  private drain(): void {
    while (this.metaBusy < 4 && this.metaQueue.length) {
      const k = this.metaQueue.shift()!;
      const c = this.byAddr.get(k);
      if (!c || this.meta.has(k)) continue;
      this.metaBusy++;
      void this.loadMeta(c)
        .catch(() => {
          /* try again on the next list refresh */
        })
        .finally(() => {
          this.metaBusy--;
          this.drain();
        });
    }
  }

  private async loadMeta(c: Coin): Promise<void> {
    const raw = await this.book.launchMeta(c.token, c.launchBlock);
    const k = c.token.toLowerCase();
    if (!raw || this.cfg.noPicture.includes(k)) {
      this.meta.set(k, { description: '', url: null });
    } else {
      const type = sniffImage(raw.image);
      // Only checked raster bytes become a picture: never SVG, never markup, never a data: URL.
      const url = type ? URL.createObjectURL(new Blob([raw.image as BlobPart], { type })) : null;
      this.meta.set(k, { description: cleanMultiline(raw.description, 300), url });
    }
    this.emit('meta', k);
  }
}

