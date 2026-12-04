/** The swap box: DOGE <-> coin and coin <-> coin, exact amount in, instant local quote confirmed by the contract. */
import { formatAmount, formatExact, parseAmount } from '../money';
import { plainError } from '../park';
import { buyOut, impactBps, minWithSlippage, sellOut, swapOut } from '../quote';
import { cleanText, shortAddr } from '../text';
import { doSwap, type Side } from './actions';
import { coinPic } from './coinpic';
import { feePerGas } from './confirm';
import { dogeBadge, el, icon, sheet, type Sheet } from './dom';
import type { Coin, State } from './state';

const SLIPS: [string, bigint][] = [
  ['0.5%', 50n],
  ['1%', 100n],
  ['2%', 200n],
  ['5%', 500n],
];
const SLIP_KEY = 'dogelaunch.slippage';

const sym = (s: Side) => (s.kind === 'doge' ? 'DOGE' : s.coin.dSymbol);
const same = (a: Side, b: Side) => (a.kind === 'doge' ? b.kind === 'doge' : b.kind === 'coin' && a.coin.token === b.coin.token);
const short = (v: bigint) => formatAmount(v, { frac: 4, sig: 4 });

export interface SwapBox {
  pick(token: string): void;
  focus(): void;
}

export function mountSwap(state: State, root: HTMLElement, openWallet: (o?: Element | null) => void, openLaunch: (o?: Element | null) => void): SwapBox {
  let from: Side = { kind: 'doge' };
  let to: Side | null = null;
  let slip = BigInt(localStorage.getItem(SLIP_KEY) ?? '200');
  if (!SLIPS.some((s) => s[1] === slip)) slip = 200n;
  let seq = 0;
  let confirmed: { key: string; out: bigint } | null = null;
  let checking = false;
  let quoteErr = '';
  let busy = false;
  let timer = 0;

  const amountIn = el('input', { id: 'dl-pay', class: 'dl-amt dl-mono', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-describedby': 'dl-pay-bal', spellcheck: 'false' }) as HTMLInputElement;
  const outEl = el('output', { id: 'dl-get', class: 'dl-amt dl-mono', for: 'dl-pay', 'aria-live': 'polite' }, '0');
  const fromBtn = el('button', { type: 'button', class: 'dl-tok', 'aria-label': 'Coin you pay with' });
  const toBtn = el('button', { type: 'button', class: 'dl-tok', 'aria-label': 'Coin you get' });
  const balLine = el('small', { id: 'dl-pay-bal', class: 'dl-bal' });
  const maxBtn = el('button', { type: 'button', class: 'dl-max' }, 'Max');
  const toBal = el('small', { class: 'dl-bal' });
  const flip = el('button', { type: 'button', class: 'dl-flip', 'aria-label': 'Swap the two sides' }, icon('flip'));
  const rate = el('p', { class: 'dl-rate dl-mono' });
  const atLeast = el('p', { class: 'dl-least' });
  const impact = el('p', { class: 'dl-impact', role: 'status' });
  const tails = el('p', { class: 'dl-tails dl-mono' });
  const go = el('button', { type: 'button', class: 'dl-go', id: 'dl-swap-go' }) as HTMLButtonElement;
  const slipBtns = SLIPS.map(([label, v]) => el('button', { type: 'button', class: 'dl-slip-b', 'aria-pressed': v === slip ? 'true' : 'false' }, label));
  const facts = el('ul', { class: 'dl-facts' });
  const mini = el(
    'button',
    { type: 'button', class: 'dl-mini-launch' },
    el('span', { class: 'dl-ml-pic', 'aria-hidden': 'true' }, '+'),
    el('span', { class: 'dl-ml-t' }, el('b', {}, 'Make your own'), el('small', {}, 'in one click')),
    el('span', { class: 'dl-ml-go', 'aria-hidden': 'true' }, 'Launch'),
  );
  mini.addEventListener('click', () => openLaunch(mini));

  root.replaceChildren(
    el('h2', { class: 'dl-swap-h' }, 'Swap'),
    el('div', { class: 'dl-field' }, el('label', { for: 'dl-pay', class: 'dl-fl' }, 'You pay'), amountIn, fromBtn, el('div', { class: 'dl-balrow' }, balLine, maxBtn)),
    flip,
    el('div', { class: 'dl-field' }, el('span', { class: 'dl-fl', id: 'dl-get-l' }, 'You get'), outEl, toBtn, el('div', { class: 'dl-balrow' }, toBal)),
    rate,
    atLeast,
    el('div', { class: 'dl-slip', role: 'group', 'aria-label': 'Slippage: how much less you accept' }, el('span', { class: 'dl-slip-l' }, 'Slippage'), ...slipBtns),
    impact,
    tails,
    go,
    facts,
    mini,
  );

  slipBtns.forEach((b, i) =>
    b.addEventListener('click', () => {
      slip = SLIPS[i]![1];
      localStorage.setItem(SLIP_KEY, String(slip));
      slipBtns.forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      update();
    }),
  );
  amountIn.addEventListener('input', () => update(true));
  flip.addEventListener('click', () => {
    if (!to) return;
    [from, to] = [to, from];
    amountIn.value = '';
    update(true);
  });
  maxBtn.addEventListener('click', async () => {
    const b = state.balances;
    if (!b) return;
    if (from.kind === 'coin') amountIn.value = formatExact(b.coins.get(from.coin.token) ?? 0n);
    else {
      // Keep some DOGE for fees. On DogeOS the data fee makes each trade cost a few hundredths of a DOGE, so keep
      // half a DOGE: enough for this trade and a handful more.
      let reserve = state.cfg.l1FeeOracle ? 5n * 10n ** 17n : 10n ** 16n;
      try {
        const g = 400_000n * (await feePerGas(state)) * 2n;
        if (g > reserve) reserve = g;
      } catch {
        /* keep the default */
      }
      const v = b.doge > reserve ? b.doge - reserve : 0n;
      amountIn.value = formatExact(v - (v % 10n ** 12n)); // keep it readable: at most 6 decimals
    }
    update(true);
  });
  fromBtn.addEventListener('click', () => pickSide('from', fromBtn));
  toBtn.addEventListener('click', () => pickSide('to', toBtn));

  // ---------------------------------------------------------------- picker

  let pickerSheet: Sheet | null = null;
  function pickSide(which: 'from' | 'to', opener: Element): void {
    if (!pickerSheet) pickerSheet = sheet('dl-pick', 'Pick a coin', 'dl-pick');
    const s = pickerSheet;
    s.title.textContent = which === 'from' ? 'You pay with' : 'You get';
    const q = el('input', { type: 'search', class: 'dl-in', placeholder: 'Name, ticker or address', 'aria-label': 'Search coins' }) as HTMLInputElement;
    const ul = el('ul', { class: 'dl-pick-ul' });
    const draw = () => {
      const t = cleanText(q.value, 64).toLowerCase();
      const opts: Side[] = [{ kind: 'doge' }, ...state.coins.slice().sort((a, b) => b.index - a.index).map((c) => ({ kind: 'coin', coin: c }) as Side)];
      ul.replaceChildren(
        ...opts
          .filter((o) => !t || (o.kind === 'doge' ? 'doge dogecoin'.includes(t) : o.coin.dName.toLowerCase().includes(t) || o.coin.dSymbol.toLowerCase().includes(t) || o.coin.token.toLowerCase().includes(t)))
          .slice(0, 80)
          .map((o) => {
            const b = el(
              'button',
              { type: 'button', class: 'dl-pick-b' },
              o.kind === 'doge' ? dogeBadge('dl-pic') : coinPic(state, o.coin),
              el('span', { class: 'dl-nm' }, el('b', {}, o.kind === 'doge' ? 'Dogecoin' : o.coin.dName), el('small', {}, o.kind === 'doge' ? 'DOGE · the network coin' : `${o.coin.dSymbol} · ${shortAddr(o.coin.token)}`, o.kind === 'coin' && state.look.has(o.coin.token.toLowerCase()) ? el('span', { class: 'dl-look' }, 'Look-alike name') : '')),
              el('span', { class: 'dl-mono dl-pick-bal' }, balOf(o)),
            );
            b.addEventListener('click', () => {
              setSide(which, o);
              s.close();
            });
            return el('li', {}, b);
          }),
      );
    };
    q.addEventListener('input', draw);
    s.body.replaceChildren(q, ul);
    draw();
    s.open(opener);
    q.focus();
  }

  function balOf(o: Side): string {
    const b = state.balances;
    if (!b) return '';
    const v = o.kind === 'doge' ? b.doge : b.coins.get(o.coin.token) ?? 0n;
    return v > 0n ? short(v) : '';
  }

  function setSide(which: 'from' | 'to', o: Side): void {
    const other = which === 'from' ? to : from;
    if (other && same(o, other)) {
      // picking the other side's coin: swap sides
      [from, to] = [to ?? from, from];
    } else if (which === 'from') from = o;
    else to = o;
    if (from.kind === 'doge' && to?.kind === 'doge') to = null;
    update(true);
  }

  // ---------------------------------------------------------------- quotes

  function local(amount: bigint): bigint | null {
    if (!to) return null;
    const m = state.market;
    if (from.kind === 'doge' && to.kind === 'coin') return buyOut(m, to.coin, amount);
    if (from.kind === 'coin' && to.kind === 'doge') return sellOut(m, from.coin, amount);
    if (from.kind === 'coin' && to.kind === 'coin') return swapOut(m, from.coin, amount, to.coin);
    return null;
  }

  function keyOf(amount: bigint): string {
    const c = (s: Side | null) => (s && s.kind === 'coin' ? s.coin.token + ':' + s.coin.realDoge + ':' + s.coin.reserveToken : 'doge');
    return [c(from), c(to), amount].join('|');
  }

  async function contractQuote(amount: bigint, key: string, id: number): Promise<void> {
    try {
      let out: bigint;
      if (from.kind === 'doge' && to?.kind === 'coin') out = await state.park.quoteBuy(to.coin.token, amount);
      else if (from.kind === 'coin' && to?.kind === 'doge') out = await state.park.quoteSell(from.coin.token, amount);
      else if (from.kind === 'coin' && to?.kind === 'coin') out = await state.park.quoteSwap(from.coin.token, amount, to.coin.token);
      else return;
      if (id !== seq) return;
      confirmed = { key, out };
      quoteErr = '';
    } catch (e) {
      if (id !== seq) return;
      confirmed = null;
      quoteErr = plainError(e);
    }
    checking = false;
    update();
  }

  // ---------------------------------------------------------------- render

  function sideBtn(btn: HTMLElement, s: Side | null): void {
    btn.replaceChildren(
      ...(s === null
        ? [el('span', { class: 'dl-tok-ph' }, 'Pick a coin')]
        : [s.kind === 'doge' ? dogeBadge('dl-pic dl-pic--sm') : coinPic(state, s.coin, 'dl-pic dl-pic--sm'), el('span', { class: 'dl-tok-s' }, sym(s))]),
      icon('back', 'dl-ic dl-chev'),
    );
  }

  function update(inputChanged = false): void {
    // keep coin objects fresh (reserves change every refresh)
    if (from.kind === 'coin') {
      const c = state.coin(from.coin.token);
      if (c) from = { kind: 'coin', coin: c };
    }
    if (to?.kind === 'coin') {
      const c = state.coin(to.coin.token);
      if (c) to = { kind: 'coin', coin: c };
    }
    if (!to && from.kind === 'doge') {
      const c = state.coin(state.selected) ?? state.coins[state.coins.length - 1];
      if (c) to = { kind: 'coin', coin: c };
    }
    sideBtn(fromBtn, from);
    sideBtn(toBtn, to);
    const b = state.balances;
    const fromBal = b ? (from.kind === 'doge' ? b.doge : b.coins.get(from.coin.token) ?? 0n) : null;
    balLine.textContent = fromBal === null ? '' : `Balance: ${short(fromBal)} ${sym(from)}`;
    maxBtn.hidden = fromBal === null || fromBal === 0n;
    const toBalV = b && to ? (to.kind === 'doge' ? b.doge : b.coins.get(to.coin.token) ?? 0n) : null;
    toBal.textContent = toBalV === null || !to ? '' : `Balance: ${short(toBalV)} ${sym(to)}`;

    const parsed = parseAmount(amountIn.value);
    const amount = parsed.ok ? parsed.value : 0n;
    const est = parsed.ok && amount > 0n ? local(amount) : null;
    const key = keyOf(amount);
    if (inputChanged || (confirmed && confirmed.key !== key && !checking)) {
      confirmed = null;
      quoteErr = '';
      if (parsed.ok && amount > 0n && to && est !== null) {
        checking = true;
        const id = ++seq;
        clearTimeout(timer);
        timer = window.setTimeout(() => void contractQuote(amount, key, id), 250);
      } else {
        checking = false;
        seq++;
      }
    }
    const out = confirmed?.key === key ? confirmed.out : est;
    outEl.textContent = out === null || out === undefined ? '0' : formatAmount(out, { frac: 6, sig: 6 });
    outEl.classList.toggle('is-est', !confirmed && out !== null);

    // the coin(s) involved: always show the address tail
    const coinsIn = [from, to].filter((s): s is { kind: 'coin'; coin: Coin } => s?.kind === 'coin');
    tails.replaceChildren(...coinsIn.map((s) => el('span', {}, `${s.coin.dSymbol} coin ${shortAddr(s.coin.token)}`, state.look.has(s.coin.token.toLowerCase()) ? el('span', { class: 'dl-look' }, 'Look-alike name') : '')));
    const target = to?.kind === 'coin' ? to.coin : from.kind === 'coin' ? from.coin : null;
    facts.replaceChildren(...(target ? [el('li', {}, `1,000,000,000 ${target.dSymbol}, fixed`), el('li', {}, 'No owner · no minting')] : []));

    // rate and "at least"
    if (to && out && amount > 0n) {
      const per = (out * 10n ** 18n) / amount;
      rate.textContent = `1 ${sym(from)} = ${formatAmount(per, { frac: 4, sig: 4 })} ${sym(to)}`;
      atLeast.replaceChildren('You get at least ', el('b', { class: 'dl-mono' }, `${formatAmount(minWithSlippage(out, slip), { frac: 6, sig: 6 })} ${sym(to)}`), confirmed ? '' : ' (checking…)');
    } else {
      rate.textContent = '';
      atLeast.textContent = '';
    }
    // price impact in plain words above 5%
    let imp = 0n;
    if (to && out && amount > 0n) {
      const m = state.market;
      if (from.kind === 'doge' && to.kind === 'coin') imp = impactBps(m, 'buy', amount, out, to.coin);
      else if (from.kind === 'coin' && to.kind === 'doge') imp = impactBps(m, 'sell', amount, out, from.coin);
      else if (from.kind === 'coin' && to.kind === 'coin') imp = impactBps(m, 'swap', amount, out, from.coin, to.coin);
    }
    impact.textContent = imp > 500n ? `This trade moves the price a lot (about ${(imp / 100n).toString()}%).` : '';
    impact.hidden = imp <= 500n;

    // the one button
    const w = state.wallets;
    let label = '';
    let reason: string | null = null;
    let onGo: (() => void) | null = null;
    if (!state.loaded) reason = 'Loading coins…';
    else if (state.coins.length === 0) reason = 'No coins yet';
    else if (!to) reason = 'Pick a coin to get';
    else if (same(from, to)) reason = 'Pick two different coins';
    else if (!parsed.ok) reason = amountIn.value.trim() === '' ? 'Enter an amount' : parsed.reason;
    else if (amount === 0n) reason = 'Enter an amount above zero';
    else if (est === null) reason = 'That is more than this pool can pay';
    else if (est === 0n) reason = 'That amount is too small';
    else if (!w.address) {
      label = 'Open your wallet to swap';
      onGo = () => openWallet(go);
    } else if (w.mode === 'external' && w.external && !w.external.chainOk) {
      label = `Switch wallet to ${state.cfg.chainName}`;
      onGo = () => void w.ensureChain(w.external!.wallet.provider).catch(() => {});
    } else if (fromBal !== null && amount > fromBal) reason = `Not enough ${sym(from)}`;
    else if (quoteErr) reason = quoteErr.length > 60 ? 'The price check failed. Try again' : quoteErr;
    else if (checking || !confirmed) reason = 'Checking the price…';
    else if (confirmed.out === 0n) reason = 'That amount is too small';
    else if (busy) reason = 'Waiting for the last swap…';
    else {
      label = `Swap ${formatAmount(amount, { frac: 4, sig: 4 })} ${sym(from)} for about ${formatAmount(confirmed.out, { frac: 4, sig: 4 })} ${sym(to)}`;
      const plan = { from, to, amountIn: amount, quoteOut: confirmed.out, slippageBps: slip };
      onGo = () => {
        busy = true;
        update();
        void doSwap(state, plan).then((ok) => {
          busy = false;
          if (ok) amountIn.value = '';
          update(true);
        });
      };
    }
    go.disabled = reason !== null;
    go.textContent = reason ?? label;
    go.classList.toggle('is-off', reason !== null);
    go.onclick = onGo;
  }

  state.on('coins', () => update());
  state.on('balances', () => update());
  state.on('wallet', () => update());
  state.on('meta', () => update());
  update();

  return {
    pick(token: string) {
      const c = state.coin(token);
      if (!c) return;
      const s: Side = { kind: 'coin', coin: c };
      if (from.kind === 'doge') to = s;
      else if (to?.kind === 'doge') from = s;
      else if (!same(from, s)) to = s;
      update(true);
    },
    focus() {
      amountIn.focus();
    },
  };
}
