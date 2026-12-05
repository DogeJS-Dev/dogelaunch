/**
 * The one confirm sheet every transaction goes through: what leaves, what arrives at least, the network fee estimate
 * and which wallet signs. A locked built-in wallet is unlocked here with its PIN.
 */
import { formatAmount } from '../money';
import { plainError } from '../park';
import { feeData, l1DataFee } from '../tx';
import { pinInput } from './pinpad';
import { el, sheet, type Sheet } from './dom';
import type { State } from './state';

export interface ConfirmRow {
  label: string;
  value: string;
  sub?: string; // small second line, e.g. the coin's address tail
  tone?: 'out' | 'in';
}

export interface ConfirmSpec {
  title: string;
  rows: ConfirmRow[];
  note?: string;
  action: string; // button text, e.g. "Swap now"
  /** Gas units, for the fee line. Throws a plain error when the transaction would fail. */
  gas: () => Promise<bigint>;
  /** Length of the transaction's call data in bytes, for the rollup data fee (omit when unknown: 420 is assumed). */
  dataBytes?: number;
}

let sh: Sheet | null = null;

export function confirmSheet(state: State, spec: ConfirmSpec): Promise<{ gas: bigint } | null> {
  if (!sh) sh = sheet('dl-confirm', 'Check and confirm', 'dl-confirm');
  const s = sh;
  const w = state.wallets;
  s.title.textContent = spec.title;
  const feeVal = el('span', { class: 'dl-cf-v dl-mono' }, 'checking…');
  const err = el('p', { class: 'dl-err', role: 'alert' });
  const go = el('button', { type: 'button', class: 'dl-go' }, spec.action) as HTMLButtonElement;
  const cancel = el('button', { type: 'button', class: 'dl-ghost' }, 'Cancel');
  const needPin = w.mode === 'builtin' && !w.unlocked;
  const pin = pinInput({ id: 'dl-cf-pin', label: 'Type your 6-digit PIN to unlock your wallet' });
  const unlocked = el('p', { class: 'dl-ok', role: 'status' }, 'Wallet unlocked');
  const rows = el(
    'dl',
    { class: 'dl-cf' },
    ...spec.rows.map((r) =>
      el('div', { class: 'dl-cf-r' + (r.tone ? ' is-' + r.tone : '') }, el('dt', {}, r.label), el('dd', {}, el('span', { class: 'dl-cf-v dl-mono' }, r.value), r.sub ? el('small', { class: 'dl-cf-s dl-mono' }, r.sub) : null)),
    ),
    el('div', { class: 'dl-cf-r' }, el('dt', {}, 'Network fee'), el('dd', {}, feeVal)),
    el('div', { class: 'dl-cf-r' }, el('dt', {}, 'Signed by'), el('dd', {}, el('span', { class: 'dl-cf-v' }, w.signerLabel), el('small', { class: 'dl-cf-s dl-mono' }, w.address ?? ''))),
  );
  s.body.replaceChildren(
    rows,
    spec.note ? el('p', { class: 'dl-note' }, spec.note) : '',
    needPin
      ? el('div', { class: 'dl-pinwrap' }, pin.box, el('small', { id: 'dl-cf-pinh', class: 'dl-hint' }, 'Your wallet stays unlocked for 15 minutes of activity.'))
      : '',
    err,
    el('div', { class: 'dl-row2' }, cancel, go),
  );

  let gas: bigint | null = null;
  let feeOk = false;
  go.disabled = true;
  void (async () => {
    try {
      const [g, perGas, l1] = await Promise.all([spec.gas(), feePerGas(state), l1DataFee(state.rpc, state.cfg.l1FeeOracle, spec.dataBytes ?? 420).catch(() => 0n)]);
      gas = g;
      feeVal.textContent = 'about ' + formatAmount(g * perGas + l1, { sig: 2 }) + ' DOGE';
      feeOk = true;
      go.disabled = false;
    } catch (e) {
      feeVal.textContent = 'not available';
      err.textContent = plainError(e);
    }
  })();

  /** Unlocks with what is in the PIN boxes; on success swaps the boxes for a tick. */
  let unlocking = false;
  const tryUnlock = async (): Promise<boolean> => {
    if (w.unlocked) return true;
    if (unlocking) return false;
    if (!pin.value) {
      err.textContent = 'Type your PIN in the boxes first';
      pin.focus();
      return false;
    }
    unlocking = true;
    err.textContent = '';
    try {
      await w.unlock(pin.value);
      pin.value = '';
      s.body.querySelector('.dl-pinwrap')?.replaceWith(unlocked);
      return true;
    } catch (e) {
      pin.value = '';
      err.textContent = (e as Error).message + (pin.other ? '' : '. Check the digits, or tap "Show" to see them');
      pin.focus();
      return false;
    } finally {
      unlocking = false;
    }
  };

  return new Promise((resolve) => {
    let done = false;
    const finish = (v: { gas: bigint } | null) => {
      if (done) return;
      done = true;
      pin.value = '';
      resolve(v);
      s.close();
    };
    cancel.addEventListener('click', () => finish(null));
    s.onClose(() => {
      pin.value = '';
      if (!done) {
        done = true;
        resolve(null);
      }
    });
    go.addEventListener('click', async () => {
      if (!feeOk || gas === null) return;
      if (needPin && !w.unlocked) {
        if (!(await tryUnlock())) return;
      }
      finish({ gas });
    });
    pin.onEnter(() => void tryUnlock().then((ok) => ok && !go.disabled && go.focus()));
    pin.onComplete(() => void tryUnlock().then((ok) => ok && !go.disabled && go.focus()));
    s.open();
    (needPin ? pin : go.disabled ? cancel : go).focus();
  });
}

let feeCache: { at: number; v: bigint } | null = null;

/** Fee per gas unit for the estimate line (cached for a few seconds). */
export async function feePerGas(state: State): Promise<bigint> {
  if (feeCache && Date.now() - feeCache.at < 10000) return feeCache.v;
  const f = await feeData(state.rpc);
  feeCache = { at: Date.now(), v: f.perGas };
  return f.perGas;
}
