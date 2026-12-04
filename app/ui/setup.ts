/** #setup (not linked anywhere): for the site owner. Deploys the Park with a connected wallet and prints the config lines. */
import { DEV_PARK_KEY } from '../config';
import { formatAmount, parseAmount } from '../money';
import { decPark, encPark } from '../park';
import { doDeploy, run } from './actions';
import { copyFlash, el } from './dom';
import type { State } from './state';

export function mountSetup(state: State, root: HTMLElement, openWallet: (o?: Element | null) => void): void {
  const cfg = state.cfg;
  const vd = el('input', { id: 'dl-su-vd', class: 'dl-in dl-mono', inputmode: 'decimal', value: '1000', autocomplete: 'off' }) as HTMLInputElement;
  const fee = el('input', { id: 'dl-su-fee', class: 'dl-in dl-mono', inputmode: 'numeric', value: '100', autocomplete: 'off' }) as HTMLInputElement;
  const cut = el('input', { id: 'dl-su-cut', class: 'dl-in dl-mono', inputmode: 'numeric', value: '50', autocomplete: 'off' }) as HTMLInputElement;
  const lf = el('input', { id: 'dl-su-lf', class: 'dl-in dl-mono', inputmode: 'decimal', value: '5', autocomplete: 'off' }) as HTMLInputElement;
  const to = el('input', { id: 'dl-su-to', class: 'dl-in dl-mono', autocomplete: 'off', spellcheck: 'false', placeholder: 'your wallet address (used if left empty)' }) as HTMLInputElement;
  const who = el('p', { class: 'dl-hint' });
  const go = el('button', { type: 'button', class: 'dl-go', id: 'dl-su-go' }) as HTMLButtonElement;
  const out = el('div', { class: 'dl-su-out', 'aria-live': 'polite' });
  const kv = (k: string, v: string) => el('div', { class: 'dl-cf-r' }, el('dt', {}, k), el('dd', {}, el('span', { class: 'dl-cf-v dl-mono' }, v)));
  // ---- collecting what the contract has set aside (listing fees and the fee share). Anyone may press it; the
  //      contract can only ever pay its fixed receiving address.
  const collectBox = el('div', { class: 'dl-su-collect', hidden: true });
  async function showCollect(): Promise<void> {
    if (!cfg.park) return;
    try {
      const call = (fn: 'protocolFees' | 'FEE_TO') => state.rpc.call<string>('eth_call', [{ to: cfg.park, data: encPark(fn) }, 'latest']);
      const owed = decPark('protocolFees', await call('protocolFees')) as bigint;
      const to = decPark('FEE_TO', await call('FEE_TO')) as string;
      const btn = el('button', { type: 'button', class: 'dl-btn dl-btn--yel', id: 'dl-su-collect' }, owed > 0n ? `Collect ${formatAmount(owed)} DOGE` : 'Nothing to collect yet') as HTMLButtonElement;
      btn.disabled = owed === 0n;
      btn.addEventListener('click', async () => {
        if (!state.wallets.address) return openWallet(btn);
        btn.disabled = true;
        await run(state, `Collect ${formatAmount(owed)} DOGE`, { to: cfg.park, data: encPark('collect'), value: 0n }, null);
        void showCollect();
      });
      collectBox.replaceChildren(
        el('h2', { class: 'dl-h3' }, 'Collect'),
        el('p', { class: 'dl-hint' }, `Set aside in the contract so far: ${formatAmount(owed)} DOGE (listing fees and the fee share). It is paid to ${to} and nowhere else, whoever presses the button.`),
        btn,
      );
      collectBox.hidden = false;
    } catch {
      collectBox.hidden = true; // the first contract has nothing to collect
    }
  }
  root.replaceChildren(
    el(
      'section',
      { class: 'dl-panel dl-setup', 'aria-labelledby': 'dl-su-h' },
      el('h1', { id: 'dl-su-h', class: 'dl-swap-h' }, 'Set up DogeLaunch'),
      el('p', { class: 'dl-lead' }, 'For the site owner: put the DogeLaunch contract on the network once, then paste two lines into config.js. It costs a network fee of about 1.5 DOGE.'),
      el(
        'dl',
        { class: 'dl-cf' },
        kv('Network', cfg.chainName),
        kv('Chain id', String(cfg.chainId)),
        kv('RPC', cfg.rpc),
        kv('Explorer', cfg.explorer || '(none)'),
        kv('Contract now', cfg.park || '(not set: the app shows "Opening soon")'),
      ),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-su-vd' }, 'Starting reserve of every coin, in DOGE. This is a number that sets the starting price. You do not pay it.'), vd),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-su-fee' }, 'Fee on each trade, in hundredths of a percent (100 = 1%, at most 300)'), fee),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-su-cut' }, 'Part of that fee set aside for DogeJS development, in hundredths of a percent (50 = 0.5%). The rest stays in each coin\'s pool.'), cut),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-su-lf' }, 'Listing fee for each launch, in DOGE (keeps mass spam out)'), lf),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-su-to' }, 'Address that receives the set-aside DOGE. It can never be changed. Empty = the wallet that deploys.'), to),
      who,
      go,
      out,
      collectBox,
    ),
  );
  void showCollect();

  function update(): void {
    const v = parseAmount(vd.value);
    const f = /^\d{1,3}$/.test(fee.value.trim()) ? BigInt(fee.value.trim()) : -1n;
    const w = state.wallets;
    who.textContent = w.address ? `Signed by ${w.signerLabel} (${w.address})` : 'Open a wallet first: the deploy is paid by it.';
    let reason: string | null = null;
    if (!v.ok) reason = v.reason;
    else if (v.value === 0n) reason = 'VIRTUAL_DOGE must be above zero';
    else if (f < 0n || f > 300n) reason = 'FEE_BPS must be a whole number from 0 to 300';
    const c = /^\d{1,3}$/.test(cut.value.trim()) ? BigInt(cut.value.trim()) : -1n;
    const l = parseAmount(lf.value.trim() === '' ? '0' : lf.value);
    const toAddr = to.value.trim() === '' ? (w.address ?? '') : to.value.trim();
    if (!reason && (c < 0n || c > f)) reason = 'The set-aside part must be a whole number from 0 to the fee';
    if (!reason && !l.ok) reason = l.reason;
    if (!reason && to.value.trim() !== '' && !/^0x[0-9a-fA-F]{40}$/.test(toAddr)) reason = 'The receiving address is not an address';
    go.onclick = null;
    if (reason) {
      go.disabled = true;
      go.textContent = reason;
      return;
    }
    go.disabled = false;
    if (!w.address) {
      go.textContent = 'Open a wallet';
      go.onclick = () => openWallet(go);
      return;
    }
    const lfee = (l as { value: bigint }).value;
    go.textContent = `Deploy DogeLaunch (starting reserve ${formatAmount((v as { value: bigint }).value)}, fee ${Number(f) / 100}%, listing ${formatAmount(lfee)} DOGE)`;
    go.onclick = async () => {
      go.disabled = true;
      const r = await doDeploy(state, (v as { value: bigint }).value, f, c, lfee, toAddr);
      go.disabled = false;
      if (!r) return;
      const lines = `  park: '${r.address}',\n  deployBlock: ${r.block},`;
      const copy = el('button', { type: 'button', class: 'dl-btn' }, 'Copy the two lines');
      copy.addEventListener('click', () => void copyFlash(copy, lines));
      const use = cfg.dev ? el('button', { type: 'button', class: 'dl-btn dl-btn--yel' }, 'Use this address here') : null;
      use?.addEventListener('click', () => {
        localStorage.setItem(DEV_PARK_KEY, r.address);
        location.href = location.pathname + '?dev';
      });
      out.replaceChildren(
        el('dl', { class: 'dl-cf' }, kv('Park address', r.address), kv('Deployed in block', String(r.block))),
        el('p', { class: 'dl-hint' }, 'Put these two lines in config.js (replace the old park and deployBlock lines):'),
        el('pre', { class: 'dl-code', id: 'dl-su-lines' }, lines),
        el('div', { class: 'dl-row2' }, copy, use),
      );
    };
  }
  vd.addEventListener('input', update);
  for (const i of [fee, cut, lf, to]) i.addEventListener('input', update);
  state.on('wallet', update);
  update();
}
