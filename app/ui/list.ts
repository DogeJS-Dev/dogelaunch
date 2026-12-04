/**
 * The coin list: the first ten of New / Trending / Top (a search looks through every coin), a link to the Coins page,
 * a banner to the newest coins and the latest trades across all coins. Rows are reused (keyed by address) so focus
 * survives refreshes.
 */
import { formatAmount, formatBps, formatCompact } from '../money';
import { age, cleanText, shortAddr } from '../text';
import type { Trade } from '../candles';
import { coinPic } from './coinpic';
import { el } from './dom';
import type { Coin, State } from './state';

type Tab = 'new' | 'trending' | 'top';

export function changeEl(bps: bigint | null): HTMLElement {
  if (bps === null) return el('small', { class: 'dl-chg' }, '');
  return el('small', { class: 'dl-chg ' + (bps > 0n ? 'up' : bps < 0n ? 'dn' : '') }, formatBps(bps));
}

/** One coin's row content, also used by the launch preview. */
export function rowContent(state: State, c: Coin, chg: bigint | null, ageText: string, look: boolean): HTMLElement[] {
  return [
    coinPic(state, c),
    el(
      'span',
      { class: 'dl-nm' },
      el('b', {}, c.dName),
      el('small', {}, el('span', { class: 'dl-sym' }, c.dSymbol), ' · ', el('span', { class: 'dl-addr' }, shortAddr(c.token)), look ? el('span', { class: 'dl-look', title: 'Another, older coin has the same name or ticker' }, 'Look-alike name') : ''),
    ),
    el('span', { class: 'dl-px' }, el('b', { class: 'dl-mono' }, 'Ð ' + formatAmount(c.price, { sig: 3, frac: 3 })), changeEl(chg)),
    el('span', { class: 'dl-age dl-mono' }, ageText),
  ];
}

export function mountList(state: State, root: HTMLElement, search: HTMLInputElement, onPick: (token: string) => void): void {
  let tab: Tab = 'new';
  const tabs = (['new', 'trending', 'top'] as Tab[]).map((t) =>
    el('button', { type: 'button', role: 'tab', class: 'dl-tab', 'aria-selected': t === tab ? 'true' : 'false', 'data-t': t }, t === 'new' ? 'New' : t === 'trending' ? 'Trending' : 'Top'),
  );
  const tablist = el('div', { class: 'dl-tabs', role: 'tablist', 'aria-label': 'Sort coins' }, ...tabs);
  const rows = el('ul', { class: 'dl-rows', id: 'dl-rows', 'aria-label': 'Coins' });
  const empty = el('p', { class: 'dl-empty' });
  const count = el('p', { class: 'dl-vh', 'aria-live': 'polite' });
  const seeAll = el('a', { class: 'dl-seeall', href: '#coins' }, 'See all coins', el('span', { 'aria-hidden': 'true' }, ' →'));
  const banner = el(
    'a',
    { class: 'dl-newb', href: '#coins=new', 'aria-label': 'See the newest coins' },
    el('span', { class: 'dl-newb-stars', 'aria-hidden': 'true' }),
    el('span', { class: 'dl-newb-luna', 'aria-hidden': 'true' }, el('i', {}), el('i', {}), el('i', {})),
    el('span', { class: 'dl-newb-rocket', 'aria-hidden': 'true' }, el('img', { src: '../../images/world/mydoge-rocket.webp', alt: '', width: '47', height: '78' }), el('i', {})),
    el('span', { class: 'dl-newb-t' }, el('b', {}, 'Fresh launches'), el('small', {}, 'Click to see the newest coins. Wow.')),
  );
  const shelfRow = el('div', { class: 'dl-shelf-row' });
  const shelfBadge = el('span', { class: 'dl-shelf-badge', hidden: true }, 'Launcher');
  const shelf = el('div', { class: 'dl-shelf', hidden: true }, el('h3', { class: 'dl-h3' }, 'Your coins', shelfBadge), shelfRow);
  const feedUl = el('ul', { class: 'dl-feed-ul' });
  const feed = el('div', { class: 'dl-feed', hidden: true }, el('h3', { class: 'dl-h3' }, el('i', { class: 'dl-live', 'aria-hidden': 'true' }), 'Happening now'), feedUl);
  root.replaceChildren(tablist, el('div', { class: 'dl-thead', 'aria-hidden': 'true' }, el('span', {}, 'Coin'), el('span', {}, 'Price'), el('span', {}, 'Age')), el('div', { class: 'dl-rows-clip' }, rows, empty, seeAll, shelf, banner, feed), count);
  const items = new Map<string, HTMLLIElement>();

  tabs.forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset['t'] as Tab;
      tabs.forEach((x) => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
      render();
    }),
  );
  tablist.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]!;
    n.focus();
    n.click();
  });
  search.addEventListener('input', () => render());

  function sorted(): Coin[] {
    const q = cleanText(search.value, 64).toLowerCase();
    let list = state.coins.filter((c) => !q || c.dName.toLowerCase().includes(q) || c.dSymbol.toLowerCase().includes(q) || c.token.toLowerCase().includes(q));
    if (tab === 'new') list = list.sort((a, b) => b.index - a.index);
    else if (tab === 'top') list = list.sort((a, b) => (b.realDoge > a.realDoge ? 1 : b.realDoge < a.realDoge ? -1 : b.index - a.index));
    else {
      const act = new Map(list.map((c) => [c.token, state.activity(c)]));
      list = list.sort((a, b) => {
        const x = act.get(a.token)!;
        const y = act.get(b.token)!;
        return y.trades - x.trades || (y.volume > x.volume ? 1 : y.volume < x.volume ? -1 : 0) || (b.volumeDoge > a.volumeDoge ? 1 : b.volumeDoge < a.volumeDoge ? -1 : 0) || b.index - a.index;
      });
    }
    return list;
  }

  /** Your coins shelf: the coins this wallet holds or launched, biggest pool first. */
  let shelfKey = '';
  function renderShelf(): void {
    const me = state.wallets.address?.toLowerCase();
    const bal = state.balances && me && state.balances.owner.toLowerCase() === me ? state.balances.coins : null;
    const mine = !me ? [] : state.coins.filter((c) => c.creator.toLowerCase() === me || (bal?.get(c.token) ?? bal?.get(c.token.toLowerCase()) ?? 0n) > 0n);
    const made = mine.filter((c) => c.creator.toLowerCase() === me).length;
    const key = mine.map((c) => c.token + ':' + (bal?.get(c.token) ?? bal?.get(c.token.toLowerCase()) ?? 0n)).join('|') + '|' + made;
    if (key === shelfKey) return;
    shelfKey = key;
    shelf.hidden = mine.length === 0;
    shelfBadge.hidden = made === 0;
    shelfBadge.textContent = made > 1 ? `Launcher × ${made}` : 'First launch';
    shelfRow.replaceChildren(
      ...mine
        .sort((a, b) => (b.realDoge > a.realDoge ? 1 : b.realDoge < a.realDoge ? -1 : 0))
        .slice(0, 12)
        .map((c) => {
          const b = bal?.get(c.token) ?? bal?.get(c.token.toLowerCase()) ?? 0n;
          const isMade = c.creator.toLowerCase() === me;
          const chip = el(
            'button',
            { type: 'button', class: 'dl-shelf-c' + (isMade ? ' is-made' : ''), title: isMade ? 'You launched this one' : '' },
            coinPic(state, c, 'dl-pic dl-pic--sm'),
            el('span', {}, el('b', {}, c.dSymbol), el('small', { class: 'dl-mono' }, b > 0n ? formatCompact(b) : 'made by you')),
          );
          chip.addEventListener('click', () => onPick(c.token));
          return chip;
        }),
    );
  }

  /** The newest trades across every coin. */
  let feedKey = '';
  function renderFeed(): void {
    const all: { t: Trade; c: Coin }[] = [];
    for (const c of state.coins) for (const t of state.book.recentOf(c.token).slice(-6)) all.push({ t, c });
    all.sort((a, b) => b.t.ts - a.t.ts || b.t.block - a.t.block || b.t.logIndex - a.t.logIndex);
    const top = all.slice(0, 6);
    const now = state.now();
    const key = top.map((x) => x.t.tx + x.t.logIndex).join('|') + Math.floor(now / 20);
    if (key === feedKey) return;
    const fresh = feedKey !== '' && top[0] && !feedKey.includes(top[0].t.tx + top[0].t.logIndex);
    feedKey = key;
    feed.hidden = top.length === 0;
    feedUl.replaceChildren(
      ...top.map(({ t, c }, i) => {
        const b = el(
          'button',
          { type: 'button', class: 'dl-feed-row' + (fresh && i === 0 ? ' is-fresh' : '') },
          coinPic(state, c, 'dl-pic dl-pic--sm'),
          el('span', { class: 'dl-feed-t' }, el('b', { class: t.isBuy ? 'up' : 'dn' }, t.isBuy ? 'Buy' : 'Sell'), ' ', el('span', { class: 'dl-mono' }, formatAmount(t.doge, { frac: 2, sig: 3 })), ' DOGE of ', el('b', {}, c.dSymbol)),
          el('span', { class: 'dl-mono dl-feed-age' }, age(now - t.ts)),
        );
        b.addEventListener('click', () => onPick(c.token));
        return el('li', {}, b);
      }),
    );
  }

  function render(): void {
    const every = sorted();
    const list = every.slice(0, 10);
    const now = state.now();
    const seen = new Set<string>();
    let prev: Element | null = null;
    for (const c of list) {
      const k = c.token.toLowerCase();
      seen.add(k);
      let li = items.get(k);
      const btn = el(
        'button',
        { type: 'button', class: 'dl-row', 'aria-current': state.selected?.toLowerCase() === k ? 'true' : 'false' },
        ...rowContent(state, c, state.change(c), age(now - c.launchedAt), state.look.has(k)),
      );
      btn.addEventListener('click', () => onPick(c.token));
      if (!li) {
        li = el('li', { 'data-k': k }, btn);
        items.set(k, li);
      } else {
        const had = li.contains(document.activeElement);
        li.replaceChildren(btn);
        if (had) btn.focus();
      }
      if ((prev ? prev.nextElementSibling : rows.firstElementChild) !== li) {
        if (prev) prev.after(li);
        else rows.prepend(li);
      }
      prev = li;
    }
    for (const [k, li] of items) if (!seen.has(k)) {
      li.remove();
      items.delete(k);
    }
    empty.textContent = !state.loaded ? 'Fetching coins… much patience.' : state.coins.length === 0 ? 'No coins yet. Such empty. Launch the first one!' : list.length === 0 ? 'No coin matches that. Wow, very nothing.' : '';
    empty.hidden = empty.textContent === '';
    count.textContent = state.loaded ? `${every.length} coins` : '';
    seeAll.hidden = !state.loaded || state.coins.length === 0;
    seeAll.firstChild!.textContent = every.length > 10 ? `See all ${every.length} coins` : 'See all coins';
    banner.hidden = !state.loaded;
    renderFeed();
    renderShelf();
  }

  state.on('coins', render);
  state.on('select', render);
  state.on('trades', render);
  state.on('balances', renderShelf);
  state.on('wallet', renderShelf);
  render();
}
