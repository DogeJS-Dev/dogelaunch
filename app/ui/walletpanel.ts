/** The wallet side panel: create / restore / unlock the built-in wallet, or connect your own; then balances, send, receive, back up. */
import { getAddress, isAddress } from 'viem';
import { qrSvg } from '../../shared/qr';
import { formatAmount, formatExact, parseAmount } from '../money';
import { mulDiv } from '../money';
import { shortAddr } from '../text';
import { checkPhrase, checkPin } from '../vault';
import { doSend } from './actions';
import { coinPic } from './coinpic';
import { pinInput } from './pinpad';
import { copyFlash, dogeBadge, el, icon, setSvg, sheet, type Sheet } from './dom';
import type { Coin, State } from './state';

type View = 'auto' | 'start' | 'create' | 'restore' | 'send' | 'receive' | 'backup' | 'remove';

export interface WalletPanel {
  open(opener?: Element | null, view?: View): void;
}

export function makeWalletPanel(state: State): WalletPanel {
  const w = state.wallets;
  let s: Sheet | null = null;
  let view: View = 'auto';
  let sendPreset: Coin | null = null;

  const btn = (label: string, cls = 'dl-btn', onclick?: () => void) => {
    const b = el('button', { type: 'button', class: cls }, label) as HTMLButtonElement;
    if (onclick) b.addEventListener('click', onclick);
    return b;
  };
  const go = (v: View) => {
    view = v;
    render();
  };
  const back = () => btn('Back', 'dl-link dl-back', () => go('auto'));

  function render(): void {
    if (!s) return;
    const b = s.body;
    // never leave a secret on screen when the view changes
    b.querySelectorAll('input, textarea').forEach((i) => ((i as HTMLInputElement).value = ''));
    b.replaceChildren();
    const v = view;
    if (v === 'create') return createView(b);
    if (v === 'restore') return restoreView(b);
    if (v === 'remove') return removeView(b);
    if (v === 'backup') return backupView(b);
    if (!w.address || v === 'start') return startView(b);
    if (w.mode === 'builtin' && !w.unlocked) return lockedView(b);
    if (v === 'send') return sendView(b);
    if (v === 'receive') return receiveView(b);
    return mainView(b);
  }

  // ---------------------------------------------------------------- start

  function startView(b: HTMLElement): void {
    s!.title.textContent = 'Wallet';
    const list = el('div', { class: 'dl-wlist' });
    const drawFound = () =>
      list.replaceChildren(
        ...(w.found.length
          ? w.found.map((f) => {
              const bb = el(
                'button',
                { type: 'button', class: 'dl-wbtn' },
                f.icon ? el('img', { src: f.icon, alt: '', width: 28, height: 28 }) : el('span', { class: 'dl-letter dl-wico', 'aria-hidden': 'true' }, f.name.slice(0, 1)),
                el('span', {}, f.name),
              );
              bb.addEventListener('click', async () => {
                err.textContent = '';
                try {
                  await w.connect(f);
                  go('auto');
                } catch (e) {
                  err.textContent = (e as { code?: number }).code === 4001 ? 'You said no in your wallet. That is fine.' : 'Your wallet did not connect: ' + String((e as Error).message ?? e).slice(0, 120);
                }
              });
              return bb;
            })
          : [el('p', { class: 'dl-hint' }, 'No browser wallet found here. You can make one right here instead.')]),
      );
    const err = el('p', { class: 'dl-err', role: 'alert' });
    drawFound();
    b.append(
      el('p', { class: 'dl-lead' }, 'Two ways in. Both are free; these are test coins with no value.'),
      el('h3', { class: 'dl-h3' }, 'A wallet in this browser'),
      el('p', { class: 'dl-hint' }, 'Kept in this browser only, locked with a PIN. Back up its 12 words.'),
      el('div', { class: 'dl-stack' }, btn('Create a wallet here', 'dl-btn dl-btn--yel', () => go('create')), btn('Restore from recovery phrase', 'dl-btn', () => go('restore'))),
      w.vault ? btn('Use the wallet in this browser', 'dl-link', () => {
        w.useBuiltinMode();
        go('auto');
      }) : '',
      el('h3', { class: 'dl-h3' }, 'Use my own wallet'),
      list,
      err,
    );
  }

  // ---------------------------------------------------------------- create / restore

  function pinPair(b: HTMLElement, prefix: string): { get(): string | null; clear(): void } {
    const hint = el('small', { class: 'dl-hint dl-strength', id: prefix + '-h', 'aria-live': 'polite' });
    const first = 'Pick 6 digits you will remember. They unlock your wallet here.';
    const p1 = pinInput({ id: prefix + '-1', label: 'Choose a 6-digit PIN', hintId: prefix + '-h', otherText: 'Use a longer PIN or a passphrase instead' });
    const p2 = pinInput({ id: prefix + '-2', label: 'Type it again', other: false });
    p1.onMode(() => {
      p2.other = p1.other;
      hint.textContent = p1.other ? 'A passphrase needs 8 or more characters, or use 6+ digits' : first;
    });
    const meter = el('span', { class: 'dl-meter', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    p1.onChange(() => {
      const c = checkPin(p1.value);
      hint.textContent = p1.value ? (p1.other || p1.complete ? c.hint : 'Digit ' + (p1.value.length + 1) + ' of 6') : first;
      meter.dataset['level'] = String(c.level);
    });
    p1.onComplete(() => p2.focus());
    p1.box.append(meter, hint);
    hint.textContent = first;
    b.append(p1.box, p2.box);
    return {
      get() {
        const c = checkPin(p1.value);
        if (!c.ok) {
          hint.textContent = c.hint;
          p1.focus();
          return null;
        }
        if (p1.value !== p2.value) {
          hint.textContent = 'The two do not match';
          p2.focus();
          return null;
        }
        return p1.value;
      },
      clear() {
        p1.value = '';
        p2.value = '';
      },
    };
  }

  function createView(b: HTMLElement): void {
    s!.title.textContent = 'Create a wallet here';
    b.append(back(), el('p', { class: 'dl-lead' }, 'Your wallet is made and kept in this browser. The PIN unlocks it here; it is never sent anywhere.'));
    const pins = pinPair(b, 'dl-cr');
    const err = el('p', { class: 'dl-err', role: 'alert' });
    const make = btn('Create wallet', 'dl-btn dl-btn--yel dl-wide');
    make.addEventListener('click', async () => {
      const pin = pins.get();
      if (!pin) return;
      make.disabled = true;
      make.textContent = 'Making your wallet…';
      try {
        await w.create(pin);
        pins.clear();
        go('auto');
      } catch (e) {
        err.textContent = (e as Error).message;
        make.disabled = false;
        make.textContent = 'Create wallet';
      }
    });
    b.append(err, make);
  }

  function restoreView(b: HTMLElement): void {
    s!.title.textContent = 'Restore from recovery phrase';
    const ta = el('textarea', { id: 'dl-rs-ph', class: 'dl-in dl-mono', rows: 3, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'dl-rs-ph-h' }) as HTMLTextAreaElement;
    const phint = el('small', { class: 'dl-hint', id: 'dl-rs-ph-h' }, 'The 12 words, in order, separated by spaces.');
    b.append(back(), el('div', { class: 'dl-field' }, el('label', { for: 'dl-rs-ph' }, 'Recovery phrase'), ta, phint));
    const pins = pinPair(b, 'dl-rs');
    const err = el('p', { class: 'dl-err', role: 'alert' });
    const doit = btn('Restore wallet', 'dl-btn dl-btn--yel dl-wide');
    doit.addEventListener('click', async () => {
      const c = checkPhrase(ta.value);
      if (!c.ok) {
        phint.textContent = c.reason;
        ta.focus();
        return;
      }
      const pin = pins.get();
      if (!pin) return;
      doit.disabled = true;
      doit.textContent = 'Restoring…';
      try {
        if (w.vault && !confirm('This replaces the wallet that is in this browser now. Continue?')) throw new Error('Cancelled. Nothing changed.');
        await w.restore(ta.value, pin);
        ta.value = '';
        pins.clear();
        go('auto');
      } catch (e) {
        err.textContent = (e as Error).message;
        doit.disabled = false;
        doit.textContent = 'Restore wallet';
      }
    });
    b.append(err, doit);
  }

  // ---------------------------------------------------------------- locked

  function lockedView(b: HTMLElement): void {
    s!.title.textContent = 'Unlock your wallet';
    const p = pinInput({ id: 'dl-ul-pin', label: 'Type your 6-digit PIN' });
    const err = el('p', { class: 'dl-err', role: 'alert' });
    const un = btn('Unlock', 'dl-btn dl-btn--yel dl-wide');
    const tryIt = async () => {
      if (un.disabled) return;
      if (!p.value) {
        err.textContent = 'Type your PIN in the boxes first';
        p.focus();
        return;
      }
      err.textContent = '';
      un.disabled = true;
      un.textContent = 'Unlocking…';
      try {
        await w.unlock(p.value);
        p.value = '';
        go('auto');
      } catch (e) {
        p.value = '';
        err.textContent = (e as Error).message + (p.other ? '' : '. Check the digits, or tap "Show" to see them');
        un.disabled = false;
        un.textContent = 'Unlock';
        p.focus();
      }
    };
    un.addEventListener('click', () => void tryIt());
    p.onEnter(() => void tryIt());
    p.onComplete(() => void tryIt());
    b.append(
      el('p', { class: 'dl-addrbig dl-mono' }, shortAddr(w.address ?? '')),
      p.box,
      err,
      un,
      el('div', { class: 'dl-wfoot' }, btn('Use my own wallet instead', 'dl-link', () => go('start')), btn('Remove this wallet from this browser', 'dl-link dl-link--danger', () => go('remove'))),
    );
    setTimeout(() => p.focus(), 0);
  }

  // ---------------------------------------------------------------- main

  function heldCoins(): { coin: Coin; amount: bigint; value: bigint }[] {
    const bal = state.balances;
    if (!bal) return [];
    const out: { coin: Coin; amount: bigint; value: bigint }[] = [];
    for (const [t, a] of bal.coins) {
      const c = state.coin(t);
      if (c && a > 0n) out.push({ coin: c, amount: a, value: mulDiv(a, c.price, 10n ** 18n) });
    }
    return out.sort((x, y) => (y.value > x.value ? 1 : -1));
  }

  function mainView(b: HTMLElement): void {
    s!.title.textContent = w.mode === 'builtin' ? 'Your wallet' : w.signerLabel;
    const addr = w.address!;
    const copy = el('button', { type: 'button', class: 'dl-iconbtn', 'aria-label': 'Copy address' }, icon('copy'), el('span', { class: 'dl-tip', 'aria-hidden': 'true' }));
    copy.addEventListener('click', () => void copyFlash(copy, addr));
    const qrBtn = el('button', { type: 'button', class: 'dl-iconbtn', 'aria-label': 'Show QR code of your address' }, icon('qr'));
    qrBtn.addEventListener('click', () => go('receive'));
    const bal = state.balances;
    const held = heldCoins();
    const ext = w.mode === 'external' && w.external;
    b.append(
      el('div', { class: 'dl-whead' }, el('span', { class: 'dl-mono dl-addrbig', title: addr }, shortAddr(addr)), copy, qrBtn),
      w.mode === 'builtin' && w.vault && !w.vault.backedUp
        ? el('button', { type: 'button', class: 'dl-remind', onclick: () => go('backup') }, el('span', { class: 'dl-dot', 'aria-hidden': 'true' }), 'Back up your 12 words, so you can get this wallet back.')
        : '',
      ext && !w.external!.chainOk
        ? el('div', { class: 'dl-remind' }, `Your wallet is on another network.`, btn(`Switch to ${state.cfg.chainName}`, 'dl-link', () => void w.ensureChain(w.external!.wallet.provider).catch(() => {})))
        : '',
      el('div', { class: 'dl-wbal' }, dogeBadge('dl-pic dl-pic--lg'), el('span', {}, el('b', { class: 'dl-mono', id: 'dl-wbal-doge' }, bal ? formatAmount(bal.doge, { frac: 4 }) : '…'), el('small', {}, 'DOGE'))),
      el('div', { class: 'dl-wact' }, btn('Send', 'dl-btn', () => go('send')), btn('Receive', 'dl-btn', () => go('receive')), w.mode === 'builtin' ? btn('Back up', 'dl-btn', () => go('backup')) : ''),
      el('h3', { class: 'dl-h3' }, 'Your coins'),
      held.length
        ? el(
            'ul',
            { class: 'dl-held' },
            ...held.map((h) => {
              const bb = el('button', { type: 'button', class: 'dl-held-b' }, coinPic(state, h.coin), el('span', { class: 'dl-nm' }, el('b', {}, h.coin.dName), el('small', {}, `${h.coin.dSymbol} · ${shortAddr(h.coin.token)}`)), el('span', { class: 'dl-px' }, el('b', { class: 'dl-mono' }, formatAmount(h.amount, { frac: 2 })), el('small', { class: 'dl-mono' }, 'Ð ' + formatAmount(h.value, { frac: 4, sig: 3 }))));
              bb.addEventListener('click', () => {
                location.hash = 'c=' + h.coin.token;
                s!.close();
              });
              return el('li', {}, bb);
            }),
          )
        : el('p', { class: 'dl-empty dl-empty--sm' }, bal ? 'No coins yet. Such empty wallet.' : 'Looking…'),
      el(
        'div',
        { class: 'dl-wfoot' },
        state.cfg.faucet ? el('a', { href: state.cfg.faucet, target: '_blank', rel: 'noopener noreferrer', class: 'dl-btn dl-btn--mint' }, 'Get test coins', icon('ext'), el('span', { class: 'dl-vh' }, ' (opens in a new tab)')) : '',
        w.mode === 'builtin' ? btn('Lock', 'dl-btn', () => w.lock()) : btn('Disconnect', 'dl-btn', () => w.disconnect()),
        w.mode === 'builtin' ? btn('Remove this wallet from this browser', 'dl-link dl-link--danger', () => go('remove')) : '',
      ),
    );
  }

  // ---------------------------------------------------------------- receive

  function receiveView(b: HTMLElement): void {
    s!.title.textContent = 'Receive';
    const addr = w.address!;
    const qr = el('div', { class: 'dl-qr' });
    setSvg(qr, qrSvg(addr, 'QR code of your address'));
    const copy = btn('Copy address', 'dl-btn');
    copy.addEventListener('click', () => void copyFlash(copy, addr));
    b.append(back(), el('p', { class: 'dl-lead' }, `Send DOGE or coins on ${state.cfg.chainName} to this address.`), qr, el('p', { class: 'dl-mono dl-fulladdr' }, addr), copy);
  }

  // ---------------------------------------------------------------- send

  function sendView(b: HTMLElement): void {
    s!.title.textContent = 'Send';
    const held = heldCoins();
    const sel = el('select', { id: 'dl-sd-asset', class: 'dl-in' }, el('option', { value: '' }, 'DOGE'), ...held.map((h) => el('option', { value: h.coin.token }, `${h.coin.dSymbol} (${shortAddr(h.coin.token)})`))) as HTMLSelectElement;
    if (sendPreset) sel.value = sendPreset.token;
    const amt = el('input', { id: 'dl-sd-amt', class: 'dl-in dl-mono', inputmode: 'decimal', autocomplete: 'off', placeholder: '0' }) as HTMLInputElement;
    const to = el('input', { id: 'dl-sd-to', class: 'dl-in dl-mono', autocomplete: 'off', spellcheck: 'false', placeholder: '0x…' }) as HTMLInputElement;
    const balNote = el('small', { class: 'dl-hint' });
    const toNote = el('small', { class: 'dl-hint' });
    const max = btn('Max', 'dl-max');
    const goBtn = el('button', { type: 'button', class: 'dl-go' }) as HTMLButtonElement;
    b.append(
      back(),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-sd-asset' }, 'What'), sel),
      el('div', { class: 'dl-field' }, el('div', { class: 'dl-fl-row' }, el('label', { for: 'dl-sd-amt' }, 'Amount'), max), amt, balNote),
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-sd-to' }, 'To address'), to, toNote),
      goBtn,
    );
    const coin = () => state.coin(sel.value) ?? null;
    const balance = () => (coin() ? state.balances?.coins.get(coin()!.token) ?? 0n : state.balances?.doge ?? 0n);
    max.addEventListener('click', () => {
      const v = coin() ? balance() : balance() > 10n ** 16n ? balance() - 10n ** 16n : 0n;
      amt.value = formatExact(v);
      upd();
    });
    function upd(): void {
      const c = coin();
      balNote.textContent = `You have ${formatAmount(balance(), { frac: 6 })} ${c ? c.dSymbol : 'DOGE'}`;
      const p = parseAmount(amt.value);
      const raw = to.value.trim();
      let reason: string | null = null;
      let addr = '';
      toNote.textContent = '';
      if (!p.ok) reason = amt.value.trim() === '' ? 'Enter an amount' : p.reason;
      else if (p.value === 0n) reason = 'Enter an amount above zero';
      else if (p.value > balance()) reason = `Not enough ${c ? c.dSymbol : 'DOGE'}`;
      else if (raw === '') reason = 'Enter the address to send to';
      else if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) reason = 'That is not a full 0x address';
      else if (!isAddress(raw, { strict: true })) {
        reason = 'The address has a typo (its capital letters do not match)';
        toNote.textContent = 'Mixed-case addresses carry a checksum, and this one does not add up. Copy it again.';
      } else {
        addr = getAddress(raw);
        if (/^0x0{40}$/.test(raw)) reason = 'That is the zero address: coins sent there are lost';
        else if (c && (addr === getAddress(state.park.address) || addr === c.token)) reason = 'Coins cannot be sent to that contract';
        else if (addr === w.address) toNote.textContent = 'That is your own address.';
      }
      goBtn.disabled = reason !== null;
      goBtn.classList.toggle('is-off', reason !== null);
      goBtn.textContent = reason ?? `Review sending ${formatAmount(p.ok ? p.value : 0n, { frac: 6 })} ${c ? c.dSymbol : 'DOGE'}`;
      goBtn.onclick = reason
        ? null
        : async () => {
            goBtn.disabled = true;
            const ok = await doSend(state, { coin: c, amount: (p as { value: bigint }).value, to: addr });
            goBtn.disabled = false;
            if (ok) {
              amt.value = to.value = '';
              go('auto');
            } else upd();
          };
    }
    for (const i of [sel, amt, to]) i.addEventListener('input', upd);
    upd();
  }

  // ---------------------------------------------------------------- back up

  function backupView(b: HTMLElement): void {
    s!.title.textContent = 'Back up your wallet';
    const p = pinInput({ id: 'dl-bk-pin', label: 'Type your PIN to show the 12 words' });
    const err = el('p', { class: 'dl-err', role: 'alert' });
    const show = btn('Show my 12 words', 'dl-btn dl-btn--yel dl-wide');
    b.append(
      back(),
      el('p', { class: 'dl-lead' }, 'These 12 words are the wallet. Anyone who has them can take its coins, and without them a lost browser means lost coins.'),
      el('ul', { class: 'dl-template' }, el('li', {}, 'Write them on paper, in order.'), el('li', {}, 'Do not take a screenshot or paste them anywhere.'), el('li', {}, 'Make sure nobody is looking.')),
      p.box,
      err,
      show,
    );
    p.onEnter(() => show.click());
    show.addEventListener('click', async () => {
      show.disabled = true;
      try {
        const phrase = await w.revealPhrase(p.value);
        p.value = '';
        const words = phrase.split(' ');
        const grid = el('ol', { class: 'dl-words dl-secret', 'data-secret': '1' }, ...words.map((wd) => el('li', {}, el('span', { class: 'dl-mono' }, wd))));
        const done = btn('I wrote them down', 'dl-btn dl-btn--yel dl-wide');
        done.addEventListener('click', () => {
          grid.replaceChildren();
          w.markBackedUp();
          go('auto');
        });
        b.replaceChildren(back(), el('p', { class: 'dl-lead' }, 'Your recovery phrase. Write the words down in this order.'), grid, done);
        done.focus();
      } catch (e) {
        p.value = '';
        err.textContent = (e as Error).message;
        show.disabled = false;
      }
    });
  }

  // ---------------------------------------------------------------- remove

  function removeView(b: HTMLElement): void {
    s!.title.textContent = 'Remove this wallet';
    const inp = el('input', { id: 'dl-rm', class: 'dl-in dl-mono', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters' }) as HTMLInputElement;
    const rm = btn('Remove this wallet', 'dl-btn dl-btn--danger dl-wide');
    rm.disabled = true;
    inp.addEventListener('input', () => (rm.disabled = inp.value.trim() !== 'REMOVE'));
    rm.addEventListener('click', () => {
      if (inp.value.trim() !== 'REMOVE') return;
      w.removeBuiltin();
      inp.value = '';
      go('auto');
    });
    b.append(
      back(),
      el('p', { class: 'dl-lead' }, 'This deletes the wallet from this browser. Without its 12-word recovery phrase, its coins are gone for good.'),
      w.vault && !w.vault.backedUp ? el('p', { class: 'dl-err' }, 'You have not backed up this wallet yet.') : '',
      el('div', { class: 'dl-field' }, el('label', { for: 'dl-rm' }, 'Type REMOVE to confirm'), inp),
      rm,
    );
  }

  return {
    open(opener, v = 'auto') {
      if (!s) {
        s = sheet('dl-wallet', 'Wallet', 'dl-side');
        s.onClose(() => {
          // wipe anything typed or shown (PINs, phrase) when the panel closes
          s!.body.querySelectorAll('input, textarea').forEach((i) => ((i as HTMLInputElement).value = ''));
          s!.body.querySelectorAll('[data-secret]').forEach((n) => n.replaceChildren());
          view = 'auto';
          sendPreset = null;
          s!.body.replaceChildren();
        });
        const rerender = () => {
          if (s!.dialog.open && (view === 'auto' || (view !== 'create' && view !== 'restore' && view !== 'backup' && view !== 'send' && view !== 'remove'))) render();
        };
        state.on('wallet', rerender);
        state.on('balances', rerender);
      }
      view = v;
      render();
      s.open(opener);
      const first = s.body.querySelector<HTMLElement>('input, button.dl-btn--yel, button');
      first?.focus();
    },
  };
}
