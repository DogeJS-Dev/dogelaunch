/** Starts the app: config, network, routes (#c=, #swap, #setup), the refresh loop and the top bar. */
import { getAddress } from 'viem';
import { resolveConfig, type Config } from '../config';
import { sleep, TradeBook } from '../logs';
import { formatAmount } from '../money';
import { Park } from '../park';
import { hexNum, Rpc } from '../rpc';
import { Wallets } from '../wallet';
import { onTxDone } from './actions';
import { el } from './dom';
import { refreshPics } from './coinpic';
import { makeAbout } from './about';
import { mountAllCoins } from './allcoins';
import { mountCoinView } from './coinview';
import { makeLaunch } from './launch';
import { mountList } from './list';
import { mountSetup } from './setup';
import { mountMute, play } from './sound';
import { State } from './state';
import { mountSwap, type SwapBox } from './swap';
import { mountTrades } from './trades';
import { makeWalletPanel } from './walletpanel';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ADDR = /^0x[0-9a-fA-F]{40}$/;

export async function start(): Promise<void> {
  const cfg: Config = resolveConfig((window as unknown as { DOGELAUNCH_CONFIG?: unknown }).DOGELAUNCH_CONFIG, location, (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  });
  const rpc = new Rpc(cfg.rpc);
  const park = new Park(rpc, cfg.park);
  const book = new TradeBook(rpc, park, cfg.logRange, cfg.deployBlock);
  const wallets = new Wallets(cfg, rpc, localStorage);
  const state = new State(cfg, rpc, park, book, wallets);
  const net = cfg.dev ? 'Local dev chain' : 'DogeOS testnet';
  const statusT = $('dl-status-t');
  const statusBox = $('dl-status');
  const setStatus = (ok: boolean, text?: string) => {
    statusBox.classList.toggle('is-down', !ok);
    statusT.textContent = text ?? `${net} · test coins, no value`;
  };
  setStatus(true);

  // activity keeps the built-in wallet unlocked; 15 minutes without any locks it
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, () => wallets.touch(), { passive: true });
  wallets.on(() => {
    state.emit('wallet');
    void refreshBalances();
  });

  const panel = makeWalletPanel(state);
  const openWallet = (o?: Element | null) => panel.open(o ?? null);
  const pill = $<HTMLButtonElement>('dl-pill');
  pill.addEventListener('click', () => openWallet(pill));
  const pillT = $('dl-pill-t');
  const pillDot = $('dl-pill-dot');
  const drawPill = () => {
    const a = wallets.address;
    const b = state.balances && a && state.balances.owner === a ? state.balances : null;
    if (!a) pillT.replaceChildren(el('span', { class: 'dl-lc' }, 'Open '), el('span', { class: 'dl-cap' }, 'wallet'));
    else pillT.textContent = b ? 'Ð ' + formatAmount(b.doge, { frac: 3, sig: 3 }) : '…';
    pill.classList.toggle('is-locked', wallets.mode === 'builtin' && !wallets.unlocked);
    const remind = wallets.mode === 'builtin' && !!wallets.vault && !wallets.vault.backedUp;
    pillDot.hidden = !remind;
    pill.setAttribute('aria-label', !a ? 'Open wallet' : `Wallet ${a.slice(0, 6)}…${a.slice(-4)}${b ? ', ' + formatAmount(b.doge, { frac: 3 }) + ' DOGE' : ''}${wallets.mode === 'builtin' && !wallets.unlocked ? ', locked' : ''}${remind ? ', not backed up yet' : ''}`);
  };
  state.on('wallet', drawPill);
  state.on('balances', drawPill);
  drawPill();

  let lastBal = 0;
  async function refreshBalances(): Promise<void> {
    const a = wallets.address;
    if (!a) {
      if (state.balances) {
        state.balances = null;
        state.emit('balances');
      }
      return;
    }
    try {
      const r = await park.balances(a, state.coins.map((c) => c.token));
      if (wallets.address !== a) return;
      state.balances = { ...r, owner: a };
      lastBal = Date.now();
      state.emit('balances');
    } catch {
      /* next tick */
    }
  }

  wallets.discover();

  const main = $('dl-main');
  const tabbar = document.querySelector('.dl-tabbar') as HTMLElement;
  mountMute($('dl-mute'));
  const about = makeAbout(state);
  const aboutBtn = $('dl-nav-about');
  aboutBtn.addEventListener('click', () => about(aboutBtn));

  // ---------------------------------------------------------------- #setup
  if (location.hash === '#setup') {
    document.body.classList.add('is-setup');
    $('dl-launch-btn').hidden = true;
    mountSetup(state, main, openWallet);
    // The setup screen has no market yet, but the wallet's DOGE balance must still show (the deploy is paid from it).
    void refreshBalances();
    setInterval(() => {
      if (!document.hidden) void refreshBalances();
    }, 5000);
    window.addEventListener('hashchange', () => location.reload());
    void pingLoop(rpc, setStatus, net);
    return;
  }

  // ---------------------------------------------------------------- closed
  if (!cfg.park) {
    document.body.classList.add('is-closed');
    main.querySelectorAll('.dl-empty').forEach((e) => (e.textContent = ''));
    $('dl-closed').hidden = false;
    for (const id of ['dl-main', 'dl-launch-btn', 'dl-pill']) ($(id) as HTMLElement & { inert: boolean }).inert = true;
    (tabbar as HTMLElement & { inert: boolean }).inert = true;
    ($('dl-q') as HTMLInputElement).disabled = true;
    $('dl-pill').setAttribute('disabled', '');
    $('dl-launch-btn').setAttribute('disabled', '');
    setStatus(true, 'DogeOS testnet · opening soon');
    window.addEventListener('hashchange', () => {
      if (location.hash === '#setup') location.reload();
    });
    return;
  }

  // ---------------------------------------------------------------- the app
  for (let attempt = 0; ; attempt++) {
    try {
      state.market = await park.market();
      break;
    } catch {
      const wait = Math.min(30, 2 ** (attempt + 1));
      setStatus(false, `The network is not answering. Trying again in ${wait} s`);
      await sleep(wait * 1000);
    }
  }
  setStatus(true);

  let swap: SwapBox | null = null;
  let pendingSelect: string | null = null;
  /** 'trade': list, chart and swap. 'coins': the wide table of every coin. */
  const allBox = $('dl-all');
  const setView = (v: 'trade' | 'coins') => {
    if (document.body.dataset['view'] === v) return;
    document.body.dataset['view'] = v;
    allBox.hidden = v !== 'coins';
    main.hidden = v === 'coins';
    $('dl-nav-trade').removeAttribute('aria-current');
    $('dl-nav-coins').removeAttribute('aria-current');
    $(v === 'trade' ? 'dl-nav-trade' : 'dl-nav-coins').setAttribute('aria-current', 'page');
    state.emit('view');
    window.dispatchEvent(new Event('resize'));
  };
  const setTab = (t: string) => {
    if (t === 'wallet') return openWallet(tabbar.querySelector('[data-tab="wallet"]'));
    if (document.body.dataset['view'] === 'coins') {
      history.replaceState(null, '', location.pathname + location.search + (state.selected ? '#c=' + state.selected : '#trade'));
      setView('trade');
    }
    main.dataset['tab'] = t;
    document.body.dataset['tab'] = t;
    tabbar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset['tab'] === t ? 'true' : 'false'));
  };
  tabbar.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset['tab']!)));
  const narrow = () => window.matchMedia('(max-width: 860px)').matches;

  const select = (token: string, fromList = false) => {
    const c = state.coin(token);
    if (!c) {
      pendingSelect = token; // not in the list yet (just launched): picked on the next refresh
      return;
    }
    state.selected = c.token;
    if (document.body.dataset['view'] !== 'coins') history.replaceState(null, '', location.pathname + location.search + '#c=' + c.token);
    state.urgentMeta(c.token);
    void book.load(c.token, c.launchBlock);
    swap?.pick(c.token);
    state.emit('select');
    if (fromList) play('tick');
    if (fromList && narrow()) setTab('chart');
  };

  mountList(state, $('dl-list'), $<HTMLInputElement>('dl-q'), (t) => select(t, true));
  mountCoinView(state, $('dl-chart'));
  mountTrades(state, $('dl-trades'));
  const launch = makeLaunch(state, (token) => {
    setView('trade');
    select(token);
    void tick(true);
  }, openWallet);
  swap = mountSwap(state, $('dl-swap'), openWallet, (o) => launch(o));
  const allCoins = mountAllCoins(state, allBox, $<HTMLInputElement>('dl-q'));
  const lb = $('dl-launch-btn');
  lb.addEventListener('click', () => launch(lb));
  onTxDone(() => void tick(true));

  book.on((tok) => state.emit('trades', tok ? tok.toLowerCase() : undefined));
  state.on('meta', (tok) => tok && refreshPics(state, tok));

  const route = () => {
    const h = location.hash;
    if (h === '#setup') return location.reload();
    const cm = /^#coins(?:=(new|trending|top|oldest|last))?$/.exec(h);
    if (cm) {
      setView('coins');
      if (cm[1]) allCoins.sort(cm[1]);
      allBox.focus({ preventScroll: true });
      return;
    }
    setView('trade');
    const m = /^#c=(0x[0-9a-fA-F]{40})$/.exec(h);
    if (m && ADDR.test(m[1]!)) {
      const a = getAddress(m[1]!);
      if (state.coin(a)) select(a);
      else pendingSelect = a;
    }
    if (h === '#swap') {
      if (narrow()) setTab('swap');
      swap?.focus();
    }
  };
  window.addEventListener('hashchange', route);

  // ---------------------------------------------------------------- refresh loop
  let fails = 0;
  let timer = 0;
  let inflight: Promise<void> | null = null;
  /** One refresh at a time; a forced refresh asked for during another one runs right after it. */
  function tick(force = false): Promise<void> {
    if (inflight) return force ? inflight.then(() => tick(true)) : inflight;
    inflight = refresh(force).finally(() => {
      inflight = null;
    });
    return inflight;
  }
  async function refresh(force: boolean): Promise<void> {
    clearTimeout(timer);
    let next = 4000;
    try {
      const latest = hexNum(await rpc.call('eth_blockNumber'));
      if (book.head < 0) await book.start(latest);
      if (latest !== state.latest || force || !state.loaded) {
        const blk = await rpc.call<{ timestamp: string } | null>('eth_getBlockByNumber', ['0x' + latest.toString(16), false]);
        if (blk) state.chainTime = hexNum(blk.timestamp);
        state.setCoins(await park.listAll());
        await book.poll(latest);
        state.latest = latest;
        const want = pendingSelect && state.coin(pendingSelect) ? pendingSelect : null;
        if (want) pendingSelect = null;
        if (want) select(want);
        else if (!state.selected) {
          const first = [...state.coins].sort((a, b) => b.index - a.index)[0]?.token;
          if (first) select(first);
        }
        await refreshBalances();
      } else if (Date.now() - lastBal > 15000) await refreshBalances();
      fails = 0;
      setStatus(true);
    } catch {
      fails++;
      next = Math.min(30000, 4000 * 2 ** fails);
      setStatus(false, `The network is not answering. Trying again in ${Math.round(next / 1000)} s`);
    }
    clearTimeout(timer);
    if (document.visibilityState === 'visible') timer = window.setTimeout(() => void tick(), next);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void tick();
    else clearTimeout(timer);
  });
  // ages ("2m") move on even when no new block arrives
  setInterval(() => {
    if (document.visibilityState === 'visible') state.emit('trades');
  }, 30000);
  route();
  await tick(true);
  if (location.hash === '#swap') route();
}

/** In #setup: just keep the status dot honest. */
async function pingLoop(rpc: Rpc, setStatus: (ok: boolean, t?: string) => void, net: string): Promise<void> {
  let fails = 0;
  for (;;) {
    try {
      await rpc.call('eth_chainId');
      fails = 0;
      setStatus(true, `${net} · setup`);
    } catch {
      fails++;
      setStatus(false, `The network is not answering. Trying again in ${Math.min(30, 2 ** fails)} s`);
    }
    await sleep(fails ? Math.min(30000, 1000 * 2 ** fails) : 10000);
  }
}
