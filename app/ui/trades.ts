/** The selected coin's recent trades (right column, under the swap box). */
import type { Trade } from '../candles';
import { formatAmount, formatCompact } from '../money';
import { age, shortAddr } from '../text';
import { el } from './dom';
import type { State } from './state';

export function coinTrades(state: State): { list: Trade[]; complete: boolean } {
  const c = state.coin(state.selected);
  if (!c) return { list: [], complete: true };
  const h = state.book.history(c.token);
  const list = h.trades.length ? h.trades : state.book.recentOf(c.token);
  return { list, complete: h.complete };
}

export function mountTrades(state: State, root: HTMLElement): void {
  const ul = el('ul', { class: 'dl-trades-ul', 'aria-label': 'Recent trades' });
  const empty = el('p', { class: 'dl-empty dl-empty--sm' });
  const count = el('small', { class: 'dl-trades-n dl-mono' });
  root.replaceChildren(
    el('div', { class: 'dl-trades-h' }, el('h2', { class: 'dl-h3' }, 'Recent trades'), count),
    el('div', { class: 'dl-thead dl-thead--tr', 'aria-hidden': 'true' }, el('span', {}, 'When'), el('span', {}, 'Trade'), el('span', {}, 'DOGE'), el('span', {}, 'Coins'), el('span', {}, 'Who')),
    el('div', { class: 'dl-trades-clip' }, ul, empty),
  );
  let shown = '';
  function render(): void {
    const c = state.coin(state.selected);
    const { list, complete } = coinTrades(state);
    const now = state.now();
    const newest = [...list].reverse().slice(0, 80);
    const key = [c?.token, complete, newest.length, newest[0]?.tx, Math.floor(now / 20)].join('|');
    if (key === shown) return;
    shown = key;
    const ex = state.cfg.explorer.replace(/\/+$/, '');
    ul.replaceChildren(
      ...newest.map((t) => {
        const who = shortAddr(t.trader);
        return el(
          'li',
          {},
          el('span', { class: 'dl-mono dl-when', title: new Date(t.ts * 1000).toLocaleString() }, age(now - t.ts)),
          el('span', { class: t.isBuy ? 'up' : 'dn' }, t.isBuy ? 'Buy' : 'Sell'),
          el('span', { class: 'dl-mono' }, formatAmount(t.doge, { frac: 2, sig: 3 })),
          el('span', { class: 'dl-mono' }, formatCompact(t.tokens)),
          ex
            ? el('a', { class: 'dl-mono dl-who', href: `${ex}/tx/${t.tx}`, target: '_blank', rel: 'noopener noreferrer', title: 'See this trade on the block explorer' }, who, el('span', { class: 'dl-vh' }, ' (opens the block explorer in a new tab)'))
            : el('span', { class: 'dl-mono dl-who' }, who),
        );
      }),
    );
    count.textContent = c && list.length ? `${list.length}${complete ? '' : '+'}` : '';
    empty.textContent = !c ? '' : newest.length === 0 ? (complete ? 'No trades yet. Be the first, wow.' : 'Fetching trades…') : '';
    empty.hidden = empty.textContent === '';
  }
  state.on('select', () => {
    shown = '';
    render();
  });
  state.on('coins', render);
  state.on('trades', (tok) => {
    if (!tok || tok === state.selected?.toLowerCase()) render();
  });
  render();
}
