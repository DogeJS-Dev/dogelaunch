/** The Coins page: every coin in one wide table with a small 24-hour chart, sorted five ways. A row opens the coin. */
import { priceAfter, priceBefore } from '../candles';
import { formatAmount, formatCompact } from '../money';
import { age, cleanText, shortAddr } from '../text';
import { coinPic } from './coinpic';
import { el } from './dom';
import { changeEl } from './list';
import { play } from './sound';
import type { Coin, State } from './state';

type Sort = 'trending' | 'new' | 'top' | 'oldest' | 'last';
const SORTS: [Sort, string][] = [
  ['trending', 'Trending'],
  ['new', 'New'],
  ['top', 'Top'],
  ['oldest', 'Oldest'],
  ['last', 'Last trade'],
];
const NS = 'http://www.w3.org/2000/svg';

interface Row {
  c: Coin;
  chg: bigint | null;
  vol: bigint;
  trades: number;
  traders: number;
  pts: [number, number][]; // [0..1 across the last 24 hours (or the coin's life, if younger), price], oldest first
}

/** A small line chart of the last 24 hours: green when the coin is up over them, red when down. */
function spark(pts: [number, number][], up: boolean | null): SVGSVGElement {
  const W = 120;
  const H = 36;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'dl-spark ' + (up === null ? '' : up ? 'up' : 'dn'));
  svg.setAttribute('aria-hidden', 'true');
  const lo = Math.min(...pts.map((p) => p[1]));
  const hi = Math.max(...pts.map((p) => p[1]));
  const y = (v: number) => (hi === lo ? H / 2 : 3 + (1 - (v - lo) / (hi - lo)) * (H - 6)).toFixed(1);
  // a step line: the price holds until the next trade moves it
  let d = `M0 ${y(pts[0]![1])}`;
  for (let i = 1; i < pts.length; i++) d += `H${(pts[i]![0] * W).toFixed(1)}V${y(pts[i]![1])}`;
  d += `H${W}`;
  const area = document.createElementNS(NS, 'path');
  area.setAttribute('d', `${d}V${H}H0Z`);
  area.setAttribute('class', 'dl-spark-a');
  const line = document.createElementNS(NS, 'path');
  line.setAttribute('d', d);
  line.setAttribute('class', 'dl-spark-l');
  svg.append(area, line);
  return svg;
}

export function mountAllCoins(state: State, root: HTMLElement, search: HTMLInputElement): { sort(s: string): void } {
  let sort: Sort = 'trending';
  const tabs = SORTS.map(([k, label]) => el('button', { type: 'button', role: 'tab', class: 'dl-ac-tab', 'aria-selected': k === sort ? 'true' : 'false', 'data-s': k }, label));
  const count = el('small', { class: 'dl-ac-n', 'aria-live': 'polite' });
  const body = el('div', { class: 'dl-ac-rows', role: 'rowgroup' });
  const empty = el('p', { class: 'dl-empty' });
  const hd = (t: string, cls = '') => el('span', { role: 'columnheader', class: cls }, t);
  root.replaceChildren(
    el('div', { class: 'dl-ac-top' }, el('h1', { class: 'dl-ac-h' }, 'Coins'), count),
    el('div', { class: 'dl-ac-tabs', role: 'tablist', 'aria-label': 'Sort coins' }, ...tabs),
    el(
      'div',
      { class: 'dl-ac-table', role: 'table', 'aria-label': 'All coins' },
      el('div', { class: 'dl-ac-head', role: 'row' }, hd('Coin'), hd('Last 24h', 'c-spark'), hd('Price'), hd('Market cap', 'c-cap'), hd('24h'), hd('Age', 'c-age'), hd('Swapped 24h', 'c-vol'), hd('Wallets 24h', 'c-who'), hd('Trades 24h', 'c-n')),
      body,
    ),
    empty,
  );
  body.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.dl-ac-row')) play('tick');
  });
  tabs.forEach((b) =>
    b.addEventListener('click', () => {
      sort = b.dataset['s'] as Sort;
      tabs.forEach((x) => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
      shown = '';
      render();
    }),
  );
  search.addEventListener('input', () => {
    shown = '';
    render();
  });

  function rows(): Row[] {
    const v = state.market.virtualDoge;
    const q = cleanText(search.value, 64).toLowerCase();
    const list = state.coins.filter((c) => !q || c.dName.toLowerCase().includes(q) || c.dSymbol.toLowerCase().includes(q) || c.token.toLowerCase().includes(q));
    const out = list.map((c): Row => {
      const tr = state.book.recentOf(c.token);
      const who = new Set<string>();
      let vol = 0n;
      const now = state.now();
      const from = Math.max(now - 86400, Math.min(c.launchedAt, now - 60));
      const x = (ts: number) => Math.max(0, Math.min(1, (ts - from) / Math.max(1, now - from)));
      const pts: [number, number][] = [[0, tr.length ? Number(priceBefore(v, tr[0]!)) / 1e18 : Number(c.price) / 1e18]];
      for (const t of tr) {
        who.add(t.trader.toLowerCase());
        vol += t.doge;
        pts.push([x(t.ts), Number(priceAfter(v, t)) / 1e18]);
      }
      // at most 80 points: keep every k-th and the last one
      const k = Math.ceil(pts.length / 80);
      const thin = k > 1 ? pts.filter((_, i) => i % k === 0 || i === pts.length - 1) : pts;
      return { c, chg: state.change(c), vol, trades: tr.length, traders: who.size, pts: thin };
    });
    const big = (a: bigint, b: bigint) => (a > b ? 1 : a < b ? -1 : 0);
    if (sort === 'new') out.sort((a, b) => b.c.index - a.c.index);
    else if (sort === 'oldest') out.sort((a, b) => a.c.index - b.c.index);
    else if (sort === 'top') out.sort((a, b) => big(b.c.realDoge, a.c.realDoge) || b.c.index - a.c.index);
    else if (sort === 'last') out.sort((a, b) => b.c.lastTradeAt - a.c.lastTradeAt || b.c.index - a.c.index);
    else out.sort((a, b) => b.trades - a.trades || big(b.vol, a.vol) || big(b.c.volumeDoge, a.c.volumeDoge) || b.c.index - a.c.index);
    return out;
  }

  let shown = '';
  function render(): void {
    if (document.body.dataset['view'] !== 'coins') return; // drawn when the page is opened
    const list = rows();
    const now = state.now();
    const key = list.map((r) => [r.c.token, r.c.price, r.trades, r.chg, state.meta.get(r.c.token.toLowerCase())?.url ?? ''].join(':')).join('|') + '|' + Math.floor(now / 60);
    if (key === shown) return;
    shown = key;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.['k'];
    body.replaceChildren(
      ...list.map((r) => {
        const c = r.c;
        const k = c.token.toLowerCase();
        const up = r.chg === null || r.chg === 0n ? null : r.chg > 0n;
        const cell = (cls: string, ...kids: (Node | string)[]) => el('span', { role: 'cell', class: cls }, ...kids);
        return el(
          'a',
          { class: 'dl-ac-row', role: 'row', href: '#c=' + c.token, 'data-k': k },
          cell(
            'c-coin',
            coinPic(state, c),
            el('span', { class: 'dl-nm' }, el('b', {}, c.dName), el('small', {}, el('span', { class: 'dl-sym' }, c.dSymbol), ' · ', el('span', { class: 'dl-addr' }, shortAddr(c.token)), state.look.has(k) ? el('span', { class: 'dl-look' }, 'Look-alike') : '')),
          ),
          cell('c-spark', spark(r.pts, up)),
          cell('c-px dl-mono', 'Ð ' + formatAmount(c.price, { sig: 3, frac: 3 })),
          cell('c-cap dl-mono', 'Ð ' + formatCompact(c.price * 10n ** 9n)),
          cell('c-chg', changeEl(r.chg)),
          cell('c-age dl-mono', age(now - c.launchedAt)),
          cell('c-vol dl-mono', 'Ð ' + formatAmount(r.vol, { frac: 2, sig: 3 })),
          cell('c-who dl-mono', String(r.traders)),
          cell('c-n dl-mono', String(r.trades)),
        );
      }),
    );
    if (focused) body.querySelector<HTMLElement>(`[data-k="${focused.replace(/[^0-9a-fx]/g, '')}"]`)?.focus();
    count.textContent = state.loaded ? `${list.length} coin${list.length === 1 ? '' : 's'}` : '';
    empty.textContent = !state.loaded ? 'Fetching coins… much patience.' : state.coins.length === 0 ? 'No coins yet. Such empty. Launch the first one!' : list.length === 0 ? 'No coin matches that. Wow, very nothing.' : '';
    empty.hidden = empty.textContent === '';
  }
  state.on('coins', render);
  state.on('trades', render);
  state.on('meta', () => {
    shown = '';
    render();
  });
  state.on('view', () => {
    shown = '';
    render();
  });
  render();
  return {
    sort(k) {
      const b = tabs.find((x) => x.dataset['s'] === k);
      if (b && b.getAttribute('aria-selected') !== 'true') b.click();
    },
  };
}
