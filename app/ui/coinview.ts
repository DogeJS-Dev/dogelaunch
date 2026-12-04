/**
 * The middle column: the selected coin's header, candle chart and, under it, plain readings of the chart (the Doge Moon
 * ideas: what the chart is doing, marks on the chart, the numbers in plain words). "Simple mode" hides the readings and
 * the marks and leaves a clean chart.
 */
import { buildCandles, priceAfter, priceBefore } from '../candles';
import { formatAmount, formatCompact } from '../money';
import { tradePriceWei } from '../quote';
import { headline, rangeWords, rsiWords, sinceStats, study, swingWords, toNum, type Study } from '../study';
import { agoWords, shortAddr } from '../text';
import { CandleChart, priceText, type Overlay } from './chart';
import { coinPic } from './coinpic';
import { copyFlash, el, icon } from './dom';
import { changeEl } from './list';
import type { Coin, State } from './state';
import { play } from './sound';
import { coinTrades } from './trades';

const FRAMES: [string, number][] = [
  ['5m', 300],
  ['1h', 3600],
  ['1d', 86400],
];

type MarkKey = 'H' | 'L' | 'M' | 'V' | 'A' | 'S';
const MARKS: { k: MarkKey; badge: string; title: string }[] = [
  { k: 'H', badge: 'H', title: 'Highest in view' },
  { k: 'L', badge: 'L', title: 'Lowest in view' },
  { k: 'M', badge: '↕', title: 'Biggest single move' },
  { k: 'V', badge: '▮', title: 'Busiest moment' },
  { k: 'A', badge: '~', title: 'Average of the last 20 candles' },
  { k: 'S', badge: '·', title: 'Launch price' },
];

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the choice lasts until the page closes */
    }
  },
};

const pt = (n: number): string => priceText(BigInt(Math.round(n * 1e18)));
const pct = (from: number, to: number): string => {
  if (!(from > 0)) return '';
  const p = ((to - from) / from) * 100;
  const a = Math.abs(p);
  return (p > 0 ? '+' : p < 0 ? '−' : '') + (a >= 100 ? a.toFixed(0) : a.toFixed(1)) + '%';
};
const when = (t: number, frame: number): string =>
  new Date(t * 1000).toLocaleString([], frame >= 86400 ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const dogeAmt = (n: number): string => formatAmount(BigInt(Math.round(n * 1e18)), { frac: 2, sig: 3 });

export function mountCoinView(state: State, root: HTMLElement): void {
  let frame = 300;
  let simple = store.get('dl-simple') === '1';
  let off = new Set<string>((store.get('dl-marks-off') ?? '').split(',').filter(Boolean));

  const head = el('div', { class: 'dl-coinhead' });
  const desc = el('p', { class: 'dl-desc' });
  const frameBtns = FRAMES.map(([label, s]) => el('button', { type: 'button', class: 'dl-tf-b', 'aria-pressed': s === frame ? 'true' : 'false', 'data-s': String(s) }, label));
  const loading = el('span', { class: 'dl-loading', 'aria-live': 'polite' });
  let style: 'candles' | 'line' = store.get('dl-style') === 'line' ? 'line' : 'candles';
  const styleBtns = (['candles', 'line'] as const).map((k) =>
    el('button', { type: 'button', class: 'dl-tf-b dl-st-b', 'aria-pressed': k === style ? 'true' : 'false', 'data-k': k, 'aria-label': k === 'candles' ? 'Candle chart' : 'Line chart', title: k === 'candles' ? 'Candles' : 'Line' }, el('i', { class: 'dl-st-i dl-st-i--' + k, 'aria-hidden': 'true' }), k === 'candles' ? 'Candles' : 'Line'),
  );
  const stats = el('div', { class: 'dl-stats', id: 'dl-stats' });
  const canvas = el('canvas', { class: 'dl-canvas', role: 'img', 'aria-label': 'Price chart' }) as HTMLCanvasElement;
  const tip = el('p', { class: 'dl-tip-line dl-mono', hidden: true });
  const chart = new CandleChart(canvas, tip);
  const read = el('div', { class: 'dl-read', id: 'dl-read' });
  root.classList.toggle('is-simple', simple);
  root.replaceChildren(
    head,
    desc,
    stats,
    el('div', { class: 'dl-tf-row' }, el('div', { class: 'dl-tf', role: 'group', 'aria-label': 'Candle size' }, ...frameBtns), el('div', { class: 'dl-tf dl-st', role: 'group', 'aria-label': 'Chart style' }, ...styleBtns), loading),
    el('div', { class: 'dl-canvas-wrap' }, canvas, tip),
    read,
  );
  frameBtns.forEach((b) =>
    b.addEventListener('click', () => {
      frame = Number(b.dataset['s']);
      frameBtns.forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      shownRead = '';
      draw();
    }),
  );
  chart.setStyle(style);
  styleBtns.forEach((b) =>
    b.addEventListener('click', () => {
      style = b.dataset['k'] as 'candles' | 'line';
      store.set('dl-style', style);
      styleBtns.forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      chart.setStyle(style);
    }),
  );
  /** The mode button lives on the right of the headline bubble and always offers the other mode. */
  function modeButton(): HTMLElement {
    const b = el(
      'button',
      { type: 'button', class: 'dl-simple', id: 'dl-simple', 'data-mk': 'mode', 'data-mode': simple ? 'simple' : 'advanced' },
      el('span', { class: 'dl-simple-i' + (simple ? ' is-adv' : ''), 'aria-hidden': 'true' }),
      el('span', { class: 'dl-simple-t' }, el('b', {}, simple ? 'Advanced mode' : 'Simple mode'), el('small', {}, simple ? 'show me more · tap me' : 'just the chart · tap me')),
    );
    b.addEventListener('click', () => {
      simple = !simple;
      play('tick');
      store.set('dl-simple', simple ? '1' : '0');
      root.classList.toggle('is-simple', simple);
      shownRead = '';
      draw();
    });
    return b;
  }

  let shownHead = '';
  let lastSeen: { k: string; p: bigint } | null = null;
  function renderHead(): void {
    const c = state.coin(state.selected);
    if (!c) {
      head.replaceChildren(el('p', { class: 'dl-empty' }, state.loaded ? 'Pick a coin on the left. Very choose.' : 'Fetching coins…'));
      desc.textContent = '';
      stats.replaceChildren();
      shownHead = '';
      return;
    }
    const k = c.token.toLowerCase();
    const m = state.meta.get(k);
    const copyBtn = el('button', { type: 'button', class: 'dl-iconbtn', 'aria-label': 'Copy coin address' }, icon('copy'), el('span', { class: 'dl-tip', 'aria-hidden': 'true' }));
    copyBtn.addEventListener('click', () => void copyFlash(copyBtn, c.token));
    const ex = state.cfg.explorer;
    const info = el(
      'span',
      { class: 'dl-nm' },
      el('b', { class: 'dl-coin-name' }, c.dName),
      el('small', {}, el('span', { class: 'dl-sym' }, c.dSymbol), ' · made ' + agoWords(state.now() - c.launchedAt) + ' by ', el('span', { class: 'dl-mono' }, shortAddr(c.creator))),
      el(
        'small',
        { class: 'dl-addrline' },
        el('span', { class: 'dl-mono' }, shortAddr(c.token)),
        copyBtn,
        ex ? el('a', { href: `${ex.replace(/\/+$/, '')}/address/${c.token}`, target: '_blank', rel: 'noopener noreferrer', class: 'dl-ex' }, 'Explorer', icon('ext'), el('span', { class: 'dl-vh' }, ' (opens in a new tab)')) : '',
        state.look.has(k) ? el('span', { class: 'dl-look' }, 'Look-alike name') : '',
        el('a', { class: 'dl-report', href: `mailto:hello@dogejs.com?subject=${encodeURIComponent('Report a coin on DogeLaunch')}&body=${encodeURIComponent('Coin: ' + c.token + '\nWhat is wrong with it: ')}` }, 'Report'),
      ),
    );
    // the price flashes green or red when it moves while you watch
    const moved = lastSeen && lastSeen.k === k && lastSeen.p !== c.price ? (c.price > lastSeen.p ? ' is-tick-up' : ' is-tick-dn') : '';
    lastSeen = { k, p: c.price };
    const big = el('span', { class: 'dl-big' }, el('b', { class: 'dl-mono' + moved }, 'Ð ' + priceText(c.price)), changeEl(state.change(c)));
    const key = [k, c.price, c.realDoge, c.trades, state.book.recentOf(c.token).length, state.change(c), m?.url, state.look.has(k), Math.floor((state.now() - c.launchedAt) / 60)].join('|');
    if (key === shownHead) return;
    const hadFocus = head.contains(document.activeElement);
    shownHead = key;
    head.replaceChildren(coinPic(state, c, 'dl-pic dl-pic--lg'), info, big);
    if (hadFocus) copyBtn.focus();
    desc.textContent = m ? m.description : '';
    desc.hidden = !m || !m.description;
    renderStats(c);
  }

  /** Market cap, liquidity and the day's activity, with a bar of who holds the supply. */
  function renderStats(c: Coin): void {
    const tr = state.book.recentOf(c.token);
    let vol = 0n;
    const who = new Set<string>();
    for (const t of tr) {
      vol += t.doge;
      who.add(t.trader.toLowerCase());
    }
    const supply = 10n ** 27n;
    const out = supply > c.reserveToken ? supply - c.reserveToken : 0n;
    const outPct = Number((out * 10000n) / supply) / 100;
    const tile = (k: string, v: string, sub: string) => el('div', { class: 'dl-stat' }, el('small', {}, k), el('b', { class: 'dl-mono' }, v), el('span', {}, sub));
    stats.replaceChildren(
      tile('Market cap', 'Ð ' + formatCompact(c.price * 10n ** 9n), 'price × all coins'),
      tile('Liquidity', 'Ð ' + formatAmount(c.realDoge, { frac: 2, sig: 3 }), 'DOGE in its pool'),
      tile('Swapped 24h', 'Ð ' + formatAmount(vol, { frac: 2, sig: 3 }), `${tr.length} trade${tr.length === 1 ? '' : 's'} · ${who.size} wallet${who.size === 1 ? '' : 's'}`),
      el(
        'div',
        { class: 'dl-stat dl-stat--bar' },
        el('small', {}, 'Who holds the coins'),
        el('span', { class: 'dl-hold', role: 'img', 'aria-label': `${outPct.toFixed(2)}% with people, ${(100 - outPct).toFixed(2)}% still in the pool` }, el('i', { style: `width:${Math.max(outPct, out > 0n ? 1.5 : 0).toFixed(2)}%` })),
        el('span', {}, el('b', { class: 'dl-hold-a' }, `${outPct < 10 ? outPct.toFixed(2) : outPct.toFixed(1)}% with people`), ` · ${(100 - outPct).toFixed(outPct < 10 ? 2 : 1)}% in pool`),
      ),
    );
  }

  let shownRead = '';
  function draw(): void {
    const c = state.coin(state.selected);
    const { list, complete } = coinTrades(state);
    loading.textContent = c && !complete ? 'loading history…' : '';
    if (!c) {
      read.replaceChildren();
      shownRead = '';
      return chart.set([], frame, '');
    }
    const v = state.market.virtualDoge;
    const candles = buildCandles(list, v, frame, { until: state.now(), max: 300 });
    const ns = candles.map(toNum);
    const st = study(ns);
    const launch = Number(tradePriceWei(v, 0n, 10n ** 27n)) / 1e18;
    let overlay: Overlay | null = null;
    if (!simple && candles.length) {
      overlay = { marks: [], line: off.has('A') ? null : st.avg20, levels: off.has('S') ? [] : [{ price: launch, label: 'launch price' }] };
      if (!off.has('H') && st.high) overlay.marks.push({ i: st.high.i, kind: 'H' });
      if (!off.has('L') && st.low) overlay.marks.push({ i: st.low.i, kind: 'L' });
      if (!off.has('M') && st.biggest) overlay.marks.push({ i: st.biggest.i, kind: 'M' });
      if (!off.has('V') && st.busiest) overlay.marks.push({ i: st.busiest.i, kind: 'V' });
    }
    chart.set(candles, frame, complete ? 'No trades yet. Be the first, wow.' : 'Fetching trades…', overlay);
    const fl = FRAMES.find((f) => f[1] === frame)?.[0] ?? '';
    canvas.setAttribute('aria-label', `Price chart for ${c.dSymbol}, ${fl} candles. Last price ${priceText(c.price)} DOGE.`);
    // ---- the headline bubble (always), and the readings (not in simple mode)
    const now = state.now();
    const prices = list.map((t) => ({ before: Number(priceBefore(v, t)) / 1e18, after: Number(priceAfter(v, t)) / 1e18 }));
    const dayStart = Math.floor(now / 86400) * 86400;
    const today = sinceStats(list, prices, dayStart);
    const day = sinceStats(list, prices, now - 86400);
    const nowP = Number(c.price) / 1e18;
    let ath = launch;
    for (const p of prices) ath = Math.max(ath, p.after);
    const key = [c.token, frame, simple, list.length, complete, c.price, [...off].sort().join(''), dayStart, Math.floor(now / 60)].join('|');
    if (key === shownRead) return;
    shownRead = key;
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.['mk'];
    if (simple) read.replaceChildren(banner(c, st, fl));
    else read.replaceChildren(banner(c, st, fl), el('div', { class: 'dl-read-grid' }, doing(st), onChart(st, launch), numbers(c, today, day, nowP, ath, launch, complete)));
    if (focusKey) read.querySelector<HTMLElement>(`[data-mk="${focusKey}"]`)?.focus();
  }

  const card = (title: string, ...kids: (Node | string)[]) => el('section', { class: 'dl-rc' }, el('h3', { class: 'dl-rc-h' }, title), ...kids);
  const note = () => el('p', { class: 'dl-rc-note' }, 'This describes the chart as it is. It is not a signal to buy or sell.');
  const meter = (p: number) => el('span', { class: 'dl-meter', 'aria-hidden': 'true' }, el('i', { style: `left:${Math.max(0, Math.min(100, p)).toFixed(1)}%` }));

  function banner(c: Coin, st: Study, fl: string): HTMLElement {
    const sub =
      st.direction === 'new'
        ? `${fl} chart: not enough trades yet to read. Make a swap and watch it draw.`
        : `${fl} chart: ${st.up} of ${st.known} ${st.known === 1 ? 'check points' : 'checks point'} up. Calm words about the chart as it is, not advice.`;
    return el(
      'div',
      { class: 'dl-say dl-say--' + st.direction },
      el('img', { src: '../../images/dogelaunch-icon.webp', alt: '', width: '44', height: '44' }),
      el('div', { class: 'dl-say-t' }, el('b', {}, headline(c.dSymbol, st.direction)), el('small', {}, sub)),
      modeButton(),
    );
  }

  function doing(st: Study): HTMLElement {
    const label = st.direction === 'new' ? 'Too new to tell' : `Going ${st.direction} (${st.up} of ${st.known})`;
    return el(
      'div',
      { class: 'dl-rcol' },
      el('h3', { class: 'dl-rcol-h' }, 'What the chart is doing'),
      card(
        'Direction right now',
        el('p', { class: 'dl-rc-b' }, label),
        el(
          'ul',
          { class: 'dl-checks' },
          ...st.checks.map((k) => el('li', { class: k.ok === null ? 'is-na' : k.ok ? 'is-yes' : 'is-no' }, el('i', { 'aria-hidden': 'true' }), el('span', {}, k.label, k.ok === null ? ' (needs more candles)' : '', el('span', { class: 'dl-vh' }, k.ok === null ? '' : k.ok ? ': yes' : ': no')))),
        ),
        note(),
      ),
      card('Momentum (RSI 14)', ...(st.rsi === null ? [el('p', {}, 'Needs 15 candles and a couple of trades. Much wait.')] : [meter(st.rsi), el('p', {}, rsiWords(st.rsi))]), note()),
      card(
        'Position in its recent range',
        ...(st.range ? [meter(st.range.pct), el('p', {}, rangeWords(st.range.pct) + ` Low ${pt(st.range.lo)}, high ${pt(st.range.hi)}.`)] : [el('p', {}, 'The price has not moved yet in this view.')]),
      ),
      card('How jumpy it is', el('p', {}, st.swing === null ? 'Needs three candles with trades.' : swingWords(st.swing))),
    );
  }

  function onChart(st: Study, launch: number): HTMLElement {
    const value: Record<MarkKey, string> = {
      H: st.high ? `${pt(st.high.value)} · ${when(st.high.t, frame)}` : 'Nothing yet',
      L: st.low ? `${pt(st.low.value)} · ${when(st.low.t, frame)}` : 'Nothing yet',
      M: st.biggest ? `${st.biggest.value > 0 ? '+' : '−'}${Math.abs(st.biggest.value).toFixed(2)}% in one candle · ${when(st.biggest.t, frame)}` : 'No candle has moved yet',
      V: st.busiest ? `${dogeAmt(st.busiest.value)} DOGE in one candle · ${when(st.busiest.t, frame)}` : 'No trades in view yet',
      A: st.avg20[st.avg20.length - 1] != null ? `${pt(st.avg20[st.avg20.length - 1]!)} now · the purple line` : 'Needs 20 candles · the purple line',
      S: `${pt(launch)} · where every coin starts`,
    };
    return el(
      'div',
      { class: 'dl-rcol' },
      el('h3', { class: 'dl-rcol-h' }, 'On the chart'),
      el('p', { class: 'dl-rcol-p' }, 'From the candles in view. Switch each one on or off on the chart.'),
      ...MARKS.map((m) => {
        const on = !off.has(m.k);
        const sw = el('button', { type: 'button', role: 'switch', class: 'dl-sw', 'aria-checked': on ? 'true' : 'false', 'aria-label': `${m.title} on the chart`, 'data-mk': m.k }, el('i', { 'aria-hidden': 'true' }));
        sw.addEventListener('click', () => {
          if (off.has(m.k)) off.delete(m.k);
          else off.add(m.k);
          off = new Set(off);
          play('tick');
          store.set('dl-marks-off', [...off].join(','));
          shownRead = '';
          draw();
        });
        return el('div', { class: 'dl-mk dl-mk--' + m.k }, el('span', { class: 'dl-mk-b', 'aria-hidden': 'true' }, m.badge), el('span', { class: 'dl-mk-t' }, el('b', {}, m.title), el('small', { class: 'dl-mono' }, value[m.k])), sw);
      }),
      card('Longest runs', el('p', {}, `${st.runs.green} candle${st.runs.green === 1 ? '' : 's'} up in a row · ${st.runs.red} down in a row.`)),
    );
  }

  function numbers(c: Coin, today: ReturnType<typeof sinceStats>, day: ReturnType<typeof sinceStats>, nowP: number, ath: number, launch: number, complete: boolean): HTMLElement {
    const cell = (k: string, v: string, cls = '') => el('div', {}, el('small', {}, k), el('b', { class: 'dl-mono ' + cls }, v));
    const t = today ?? { open: nowP, high: nowP, low: nowP, now: nowP, volume: 0, trades: 0, traders: 0 };
    const chg = pct(t.open, nowP);
    const span = t.high > t.low ? ((nowP - t.low) / (t.high - t.low)) * 100 : 50;
    const levels: [string, number, boolean][] = [
      [complete ? 'Highest ever' : 'Highest loaded so far', ath, false],
      ['24-hour high', day ? Math.max(day.high, nowP) : nowP, false],
      ['Price now', nowP, true],
      ['24-hour low', day ? Math.min(day.low, nowP) : nowP, false],
      ['Launch price', launch, false],
    ];
    return el(
      'div',
      { class: 'dl-rcol' },
      el('h3', { class: 'dl-rcol-h' }, 'The numbers, in plain words'),
      card(
        'Today so far (UTC day)',
        el('div', { class: 'dl-ohlc' }, cell('Open', pt(t.open)), cell('High', pt(t.high)), cell('Low', pt(t.low)), cell('Now', `${pt(nowP)} ${chg}`, chg.startsWith('+') ? 'up' : chg.startsWith('−') ? 'dn' : '')),
        meter(span),
        el(
          'p',
          {},
          t.trades === 0
            ? 'No trades yet today. Such quiet.'
            : `${t.trades} trade${t.trades === 1 ? '' : 's'} by ${t.traders} wallet${t.traders === 1 ? '' : 's'}, ${dogeAmt(t.volume)} DOGE swapped. The dot shows where the price sits between today's low and high.`,
        ),
      ),
      card(
        'Key levels, distance from the price now',
        el(
          'ul',
          { class: 'dl-levels' },
          ...levels.map(([name, p, isNow]) => {
            const d = isNow ? '' : pct(nowP, p);
            return el('li', { class: isNow ? 'is-now' : '' }, el('span', {}, name), el('b', { class: 'dl-mono' }, pt(p)), el('small', { class: 'dl-mono ' + (d.startsWith('+') ? 'up' : d.startsWith('−') ? 'dn' : '') }, d));
          }),
        ),
      ),
      card(
        'Size',
        el(
          'ul',
          { class: 'dl-levels dl-levels--2' },
          el('li', {}, el('span', {}, 'Market cap'), el('b', { class: 'dl-mono' }, 'Ð ' + formatCompact(c.price * 10n ** 9n))),
          el('li', {}, el('span', {}, 'DOGE in its pool'), el('b', { class: 'dl-mono' }, 'Ð ' + formatAmount(c.realDoge, { frac: 2, sig: 3 }))),
          el('li', {}, el('span', {}, 'Swapped since launch'), el('b', { class: 'dl-mono' }, 'Ð ' + formatAmount(c.volumeDoge, { frac: 2, sig: 3 }))),
          el('li', {}, el('span', {}, 'Trades since launch'), el('b', { class: 'dl-mono' }, String(c.trades))),
        ),
        el('p', { class: 'dl-rc-note' }, 'Market cap is the price times the 1,000,000,000 supply. It is a size on paper, not money anyone can take out.'),
      ),
    );
  }

  // ---- live trade pops: when someone trades the coin you are watching, a small bubble floats up from the chart
  const wrap = canvas.parentElement!;
  let seen: Set<string> | null = null; // null until the coin's trades have been looked at once
  function pops(): void {
    const c = state.coin(state.selected);
    if (!c) return;
    const list = state.book.recentOf(c.token);
    const key = (t: { tx: string; logIndex: number }) => t.tx + ':' + t.logIndex;
    if (!seen) {
      seen = new Set(list.map(key));
      return;
    }
    const now = state.now();
    const fresh = list.filter((t) => !seen!.has(key(t)));
    for (const t of fresh) seen.add(key(t));
    const me = state.wallets.address?.toLowerCase();
    fresh
      .filter((t) => now - t.ts < 120)
      .slice(-4)
      .forEach((t, i) => {
        const mine = t.trader.toLowerCase() === me;
        const b = el('span', { class: 'dl-pop ' + (t.isBuy ? 'is-buy' : 'is-sell'), 'aria-hidden': 'true' }, `${mine ? 'You: ' : ''}${t.isBuy ? 'Buy' : 'Sell'} ${formatAmount(t.doge, { frac: 2, sig: 3 })} DOGE`);
        b.setAttribute('style', `right:${(86 + Math.random() * 60).toFixed(0)}px;animation-delay:${(i * 0.18).toFixed(2)}s`);
        wrap.append(b);
        setTimeout(() => b.remove(), 2600 + i * 180);
        if (!mine) setTimeout(() => play('pop'), i * 180);
      });
  }

  const all = () => {
    renderHead();
    draw();
    pops();
  };
  state.on('select', () => {
    seen = null;
    shownHead = '';
    shownRead = '';
    all();
  });
  state.on('coins', all);
  state.on('trades', (tok) => {
    if (!tok || tok === state.selected?.toLowerCase()) all();
  });
  state.on('meta', (tok) => {
    if (tok === state.selected?.toLowerCase()) renderHead();
  });
  all();
}
