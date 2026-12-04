/** "Launch a coin": name, ticker, description, picture, optional first buy, live preview, one button. */
import { makeCoinPicture, PICTURE_SIZE } from '../image';
import { formatAmount, parseAmount } from '../money';
import { buyOut, priceWei, TOTAL_SUPPLY } from '../quote';
import { checkLabel, cleanText, utf8Len } from '../text';
import { doLaunch, lastTxLink } from './actions';
import { el, sheet, type Sheet } from './dom';
import { launchShow, type LaunchShow } from './launchshow';
import { play } from './sound';
import { rowContent } from './list';
import type { Coin, State } from './state';

export function makeLaunch(state: State, onLaunched: (token: string) => void, openWallet: (o?: Element | null) => void): (opener?: Element | null) => void {
  let s: Sheet | null = null;
  let pic: { bytes: Uint8Array; url: string } | null = null;
  /** The file the person picked, at full size: only for the launch show on this screen (the network gets the small one). */
  let sharp: string | null = null;

  return (opener) => {
    if (!s) s = build();
    s.open(opener);
    (s.body.querySelector('#dl-ln-name') as HTMLInputElement).focus();
  };

  function build(): Sheet {
    const sh = sheet('dl-launch', 'Launch a coin', 'dl-launchsheet');
    const field = (id: string, label: string, input: HTMLElement, counter: HTMLElement | null, hint?: string) =>
      el('div', { class: 'dl-field' }, el('div', { class: 'dl-fl-row' }, el('label', { for: id }, label), counter), input, hint ? el('small', { class: 'dl-hint', id: id + '-h' }, hint) : '');
    const name = el('input', { id: 'dl-ln-name', class: 'dl-in', autocomplete: 'off', spellcheck: 'false', placeholder: 'Much Wow', 'aria-describedby': 'dl-ln-name-c' }) as HTMLInputElement;
    const ticker = el('input', { id: 'dl-ln-sym', class: 'dl-in dl-mono', autocomplete: 'off', spellcheck: 'false', placeholder: 'WOW', autocapitalize: 'characters', 'aria-describedby': 'dl-ln-sym-c' }) as HTMLInputElement;
    const desc = el('textarea', { id: 'dl-ln-desc', class: 'dl-in', rows: 2, placeholder: 'What is it about? (optional)', 'aria-describedby': 'dl-ln-desc-c' }) as HTMLTextAreaElement;
    const file = el('input', { id: 'dl-ln-pic', type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', class: 'dl-file' }) as HTMLInputElement;
    const buy = el('input', { id: 'dl-ln-buy', class: 'dl-in dl-mono', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-describedby': 'dl-ln-buy-h' }) as HTMLInputElement;
    const cName = el('small', { class: 'dl-count', id: 'dl-ln-name-c' });
    const cSym = el('small', { class: 'dl-count', id: 'dl-ln-sym-c' });
    const cDesc = el('small', { class: 'dl-count', id: 'dl-ln-desc-c' });
    const picBox = el('span', { class: 'dl-ln-picbox', 'aria-hidden': 'true' }, '+');
    const picNote = el('small', { class: 'dl-hint', id: 'dl-ln-pic-h', 'aria-live': 'polite' }, 'Optional. Shrunk to a small square here; your file is never uploaded.');
    const picRemove = el('button', { type: 'button', class: 'dl-link', hidden: true }, 'Remove picture');
    const buyHint = el('small', { class: 'dl-hint', id: 'dl-ln-buy-h' }, 'Optional, in the same step.');
    const preview = el('div', { class: 'dl-preview', 'aria-label': 'Preview' });
    const err = el('p', { class: 'dl-err', role: 'alert' });
    const listing = el('p', { class: 'dl-listing', id: 'dl-ln-fee', hidden: true });
    const go = el('button', { type: 'button', class: 'dl-go dl-go--pink' }) as HTMLButtonElement;
    // "Hold to launch": press and hold for a moment while the button fills up. Enter or Space on the keyboard launches
    // straight away (a key cannot be held by mistake the way a tap can).
    let act: (() => void) | null = null;
    let hold = false;
    let timer = 0;
    let filled = false;
    const HOLD_MS = 900;
    const stopHold = () => {
      clearTimeout(timer);
      timer = 0;
      go.classList.remove('is-holding');
    };
    go.addEventListener('pointerdown', (e) => {
      if (!hold || !act || go.disabled || e.button > 0) return;
      filled = false;
      go.classList.add('is-holding');
      play('charge');
      timer = window.setTimeout(() => {
        filled = true;
        stopHold();
        play('tick');
        act?.();
      }, HOLD_MS);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) go.addEventListener(ev, () => timer && stopHold());
    go.addEventListener('contextmenu', (e) => hold && e.preventDefault());
    go.addEventListener('click', (e) => {
      if (!act) return;
      if (hold && e.detail > 0) {
        // a quick tap: the hold did the work if it filled, otherwise say what to do
        if (!filled) err.textContent = 'Press and hold the button to launch. Much hold.';
        filled = false;
        return;
      }
      act();
    });

    sh.body.replaceChildren(
      el('p', { class: 'dl-lead' }, 'Fun coins with no promised value. Make one for a laugh, a friend or a meme.'),
      el('p', { class: 'dl-hint dl-kind' }, 'Keep it friendly: nothing hateful, sexual or illegal. Coins that break this are hidden from DogeLaunch.'),
      el('div', { class: 'dl-2col' }, field('dl-ln-name', 'Name', name, cName), field('dl-ln-sym', 'Ticker', ticker, cSym)),
      field('dl-ln-desc', 'Description', desc, cDesc),
      el(
        'div',
        { class: 'dl-2col' },
        el('div', { class: 'dl-field' }, el('span', { class: 'dl-fl-row' }, el('label', { for: 'dl-ln-pic' }, 'Picture')), el('div', { class: 'dl-picrow' }, el('label', { for: 'dl-ln-pic', class: 'dl-picpick' }, picBox, el('span', {}, 'Choose a picture')), file, picRemove), picNote),
        el('div', { class: 'dl-field' }, el('span', { class: 'dl-fl-row' }, el('label', { for: 'dl-ln-buy' }, 'Buy some yourself (DOGE)')), buy, buyHint),
      ),
      el('p', { class: 'dl-sub' }, 'How it will look in the list'),
      preview,
      el(
        'ul',
        { class: 'dl-template' },
        el('li', {}, '1,000,000,000 coins, all in the pool at the start.'),
        el('li', {}, 'Nobody can make more.'),
        el('li', {}, 'No owner, no pause.'),
        el('li', {}, "1% fee on each trade."),
      ),
      listing,
      err,
      go,
    );
    // the template line follows the real fee
    const feeLi = sh.body.querySelector('.dl-template li:last-child')!;
    const fee = state.market.feeBps;
    const pc = (b: bigint) => (b % 100n === 0n ? (b / 100n).toString() : (Number(b) / 100).toString());
    const cut = state.market.protocolBps ?? 0n;
    feeLi.textContent = cut > 0n ? `${pc(fee)}% fee on each trade: ${pc(fee - cut)}% stays in the coin's pool, ${pc(cut)}% goes into much fun DogeJS development.` : `${pc(fee)}% of each trade stays in the coin's pool.`;

    const setPic = (p: { bytes: Uint8Array; type: string } | null) => {
      if (pic) URL.revokeObjectURL(pic.url); // revoke the one being replaced
      if (!p && sharp) {
        URL.revokeObjectURL(sharp);
        sharp = null;
      }
      pic = p ? { bytes: p.bytes, url: URL.createObjectURL(new Blob([p.bytes as BlobPart], { type: p.type })) } : null;
      picBox.replaceChildren(pic ? el('img', { src: pic.url, alt: '' }) : '+');
      picRemove.hidden = !pic;
      update();
    };
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      if (f.size > 25 * 1024 * 1024) {
        picNote.textContent = 'That file is very big. Pick one under 25 MB.';
        return;
      }
      picNote.textContent = 'Making a small picture…';
      try {
        const r = await makeCoinPicture(f);
        if (!r) {
          picNote.textContent = 'Could not make that picture small enough. Try a simpler one.';
          return;
        }
        setPic(r);
        if (sharp) URL.revokeObjectURL(sharp);
        sharp = URL.createObjectURL(f);
        picNote.textContent = `Ready: ${PICTURE_SIZE}×${PICTURE_SIZE} ${r.type.slice(6).toUpperCase()}, ${r.bytes.length.toLocaleString()} bytes. It is kept small because a picture adds to the network fee. Your file was not uploaded.`;
      } catch {
        picNote.textContent = 'That file is not a picture this browser can read.';
      }
    });
    picRemove.addEventListener('click', () => {
      setPic(null);
      picNote.textContent = 'Picture removed.';
    });
    ticker.addEventListener('input', () => {
      const pos = ticker.selectionStart;
      const up = ticker.value.toUpperCase();
      if (up !== ticker.value) {
        ticker.value = up;
        if (pos !== null) ticker.setSelectionRange(pos, pos);
      }
    });
    for (const i of [name, ticker, desc, buy]) i.addEventListener('input', () => update());

    function update(): void {
      const n = checkLabel(name.value, 'name', 1, 32);
      const t = checkLabel(ticker.value, 'ticker', 1, 10);
      const d = checkLabel(desc.value, 'description', 0, 280, false);
      cName.textContent = `${utf8Len(name.value)}/32 bytes`;
      cSym.textContent = `${utf8Len(ticker.value)}/10 bytes`;
      cDesc.textContent = `${utf8Len(desc.value)}/280 bytes`;
      cName.classList.toggle('is-bad', !n.ok && name.value !== '');
      cSym.classList.toggle('is-bad', !t.ok && ticker.value !== '');
      cDesc.classList.toggle('is-bad', !d.ok);
      const b = buy.value.trim() === '' ? { ok: true as const, value: 0n } : parseAmount(buy.value);
      const fresh = { realDoge: 0n, reserveToken: TOTAL_SUPPLY };
      const gets = b.ok && b.value > 0n ? buyOut(state.market, fresh, b.value) : 0n;
      const dSym = cleanText(ticker.value, 20) || 'TICKER';
      buyHint.textContent = b.ok && b.value > 0n ? `You get about ${formatAmount(gets, { frac: 2 })} ${dSym} for it.` : 'Optional, in the same step.';
      // preview row, exactly like the list
      const fake: Coin = {
        token: '0x0000000000000000000000000000000000000000',
        creator: state.wallets.address ?? '0x0000000000000000000000000000000000000000',
        name: name.value,
        symbol: ticker.value,
        dName: cleanText(name.value, 64) || 'Your coin',
        dSymbol: dSym,
        launchedAt: state.now(),
        launchBlock: 0,
        realDoge: b.ok ? b.value : 0n,
        reserveToken: TOTAL_SUPPLY - gets,
        volumeDoge: 0n,
        trades: 0,
        lastTradeAt: 0,
        index: state.coins.length,
        price: 0n,
      };
      fake.price = priceWei(state.market, fake);
      const parts = rowContent(state, fake, 0n, 'now', state.coins.some((c) => c.dName.toLowerCase() === fake.dName.toLowerCase() || c.dSymbol.toLowerCase() === fake.dSymbol.toLowerCase()));
      if (pic) parts[0] = el('span', { class: 'dl-pic', 'aria-hidden': 'true' }, el('img', { src: pic.url, alt: '' }));
      const addr = parts[1]!.querySelector('.dl-addr');
      if (addr) addr.textContent = 'new address';
      preview.replaceChildren(el('div', { class: 'dl-row dl-row--preview' }, ...parts));

      const lfee = state.market.launchFee ?? 0n;
      listing.hidden = false;
      if (lfee === 0n) listing.replaceChildren(el('b', {}, 'Testnet: free to launch.'), ' You pay only the network fee while we test. On the real network there will be a small listing fee to keep spam off the list, and 0.5% of each trade will go into much fun DogeJS development.');
      else listing.replaceChildren(el('b', {}, `Listing fee: ${formatAmount(lfee)} DOGE`), ' · keeps spam off the list and goes into much fun DogeJS development.');
      let reason: string | null = null;
      if (!n.ok) reason = n.reason;
      else if (!t.ok) reason = t.reason;
      else if (!d.ok) reason = d.reason;
      else if (!b.ok) reason = b.reason;
      else if (b.value > 0n && gets === 0n) reason = 'That first buy is too small';
      else if (state.balances && b.value + lfee > state.balances.doge) reason = lfee > 0n && b.value === 0n ? `You need ${formatAmount(lfee)} DOGE for the listing fee` : lfee > 0n ? 'Not enough DOGE for the listing fee and that first buy' : 'Not enough DOGE for that first buy';
      act = null;
      hold = false;
      if (reason) {
        go.disabled = true;
        go.textContent = reason;
        go.classList.add('is-off');
        return;
      }
      go.classList.remove('is-off');
      go.disabled = false;
      if (!state.wallets.address) {
        go.textContent = `Open your wallet to launch ${dSym}`;
        act = () => openWallet(go);
        return;
      }
      go.textContent = `Hold to launch ${dSym}`;
      hold = true;
      const buyValue = b.ok ? b.value : 0n;
      act = async () => {
        go.disabled = true;
        err.textContent = '';
        let show: LaunchShow | null = null as LaunchShow | null;
        const token = await doLaunch(state, { name: name.value, symbol: ticker.value, description: desc.value, image: pic?.bytes ?? new Uint8Array(), buy: buyValue, minOut: gets }, dSym, () => {
          sh.close();
          show = launchShow(dSym, sharp ?? pic?.url ?? null);
        });
        go.disabled = false;
        if (token) {
          if (show) await show.success(lastTxLink, { token, name: name.value }); // confetti, then the person closes it (or it closes itself)
          name.value = ticker.value = desc.value = buy.value = '';
          setPic(null);
          picNote.textContent = 'Optional. Shrunk to a small square here; your file is never uploaded.';
          sh.close();
          onLaunched(token);
        } else if (show) {
          show.fail(); // the toast says what went wrong; bring the form back with everything still filled in
          sh.open(go);
        }
        update();
      };
    }
    state.on('wallet', update);
    state.on('balances', update);
    update();
    return sh;
  }
}
