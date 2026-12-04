/**
 * The launch show: while a new coin is being confirmed, the whole screen turns yellow with spinning light, the logo
 * bounces around and a loading bar fills. When the coin is live, confetti and little copies of the coin's picture
 * burst out. Decoration only: the toast still carries the real status and the explorer link.
 */
import { el } from './dom';
import { shareCardBlob, xPostUrl } from './sharecard';
import { play } from './sound';

export interface LaunchShow {
  /** The coin is live: celebrate. Resolves when the person closes the show (or after a few seconds). */
  success(link?: { href: string } | null, coin?: { token: string; name: string } | null): Promise<void>;
  /** The launch did not go through: just leave. */
  fail(): void;
}

const WORDS = ['much launch', 'very rocket', 'so coin', 'such wait', 'wow', 'many blocks', 'very soon'];
const COLORS = ['#FF6FB0', '#3DDC97', '#6A26D6', '#FFFFFF', '#2F220C', '#FF9B45', '#57B8FF'];
const ICON = '../../images/dogelaunch-icon.webp';

/** A short buzz on phones that can (and only after a tap, which a swap or launch always is). */
function buzz(pattern: number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported: fine */
  }
}

export function launchShow(symbol: string, picUrl: string | null): LaunchShow {
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bar = el('span', { class: 'dl-ls-bar-in' });
  const title = el('p', { class: 'dl-ls-t' }, `Launching ${symbol}…`);
  const word = el('p', { class: 'dl-ls-w', 'aria-hidden': 'true' }, WORDS[0]!);
  const sub = el('p', { class: 'dl-ls-s' }, 'Waiting for the network. This takes a few seconds.');
  const mascot = el('span', { class: 'dl-ls-run', 'aria-hidden': 'true' }, el('span', { class: 'dl-ls-hop' }, el('img', { src: ICON, alt: '', width: '120', height: '120' })));
  const coinIn = picUrl ? el('img', { class: 'dl-ls-coin', src: picUrl, alt: '', width: '132', height: '132' }) : el('span', { class: 'dl-ls-coin dl-ls-coin--l', 'aria-hidden': 'true' }, symbol.slice(0, 1));
  const coin = el('span', { class: 'dl-ls-coinwrap', 'aria-hidden': 'true' }, el('i', { class: 'dl-ls-ring' }), coinIn);
  const burst = el('div', { class: 'dl-ls-burst', 'aria-hidden': 'true' });
  const done = el('button', { type: 'button', class: 'dl-ls-go', hidden: '' }, 'See my coin');
  const card = el('div', { class: 'dl-ls-card' }, coin, title, word, el('span', { class: 'dl-ls-bar', 'aria-hidden': 'true' }, bar), sub, done);
  const root = el(
    'div',
    { class: 'dl-ls' + (still ? ' is-still' : ''), role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'dl-ls-rays', 'aria-hidden': 'true' }),
    el('span', { class: 'dl-ls-rays dl-ls-rays--2', 'aria-hidden': 'true' }),
    el('span', { class: 'dl-ls-glow', 'aria-hidden': 'true' }),
    el('span', { class: 'dl-ls-luna', 'aria-hidden': 'true' }, el('i', {}), el('i', {}), el('i', {})),
    el('span', { class: 'dl-ls-rocket', 'aria-hidden': 'true' }, el('img', { src: '../../images/world/mydoge-rocket.webp', alt: '', width: '94', height: '156' }), el('i', {})),
    mascot,
    burst,
    card,
  );
  document.body.append(root);
  document.body.classList.add('has-ls');
  play('whoosh');

  // Doge-speak words pop up all over the screen while it waits, and faster once the coin is live
  const SHOUTS = ['wow', 'much coin', 'very launch', 'such rocket', 'so fresh', 'many wow', 'much excite', 'very doge', 'so shiny'];
  const SHOUT_COLORS = ['#B4136A', '#6A26D6', '#0B7A4B', '#C2410C', '#1D4ED8', '#2F220C'];
  let shoutN = 0;
  const shout = () => {
    if (still || document.hidden) return;
    const w = el('span', { class: 'dl-ls-shout', 'aria-hidden': 'true' }, SHOUTS[shoutN % SHOUTS.length]!);
    // keep the words off the card in the middle: left or right third, any height
    const left = shoutN % 2 === 0 ? 3 + Math.random() * 22 : 72 + Math.random() * 18;
    w.setAttribute('style', `left:${left.toFixed(1)}%;top:${(8 + Math.random() * 78).toFixed(1)}%;color:${SHOUT_COLORS[shoutN % SHOUT_COLORS.length]};--tilt:${(Math.random() * 24 - 12).toFixed(0)}deg;font-size:${(22 + Math.random() * 22).toFixed(0)}px`);
    shoutN++;
    root.append(w);
    setTimeout(() => w.remove(), 2300);
  };
  let shouts = setInterval(shout, 800);
  shout();

  // The bar creeps toward 90% (fast at first, then slower) and only finishes when the coin is really live.
  const t0 = Date.now();
  let pct = 0;
  const tick = setInterval(() => {
    const s = (Date.now() - t0) / 1000;
    pct = Math.min(90, 90 * (1 - Math.exp(-s / 6)));
    bar.style.width = pct.toFixed(1) + '%';
  }, 120);
  let wi = 0;
  const words = setInterval(() => {
    wi = (wi + 1) % WORDS.length;
    word.textContent = WORDS[wi]!;
  }, 1400);

  const later: number[] = [];
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(tick);
    clearInterval(words);
    clearInterval(shouts);
    for (const t of later) clearTimeout(t);
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('has-ls');
    root.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !done.hidden) done.click();
  };
  document.addEventListener('keydown', onKey);

  const confetti = (n = 90) => {
    if (still || closed) return;
    for (let i = 0; i < n; i++) {
      const isCoin = i % 3 === 0;
      const a = Math.random() * Math.PI * 2;
      const d = 180 + Math.random() * Math.max(innerWidth, innerHeight) * 0.55;
      const size = isCoin ? 26 + Math.random() * 34 : 8 + Math.random() * 10;
      const p = isCoin && picUrl ? el('img', { src: picUrl, alt: '' }) : el('i', {});
      p.className = 'dl-ls-p' + (isCoin ? ' is-coin' : '');
      p.setAttribute(
        'style',
        `--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d - 120).toFixed(0)}px;--r:${(Math.random() * 1080 - 540).toFixed(0)}deg;` +
          `--d:${(1.4 + Math.random() * 1.6).toFixed(2)}s;--w:${size.toFixed(0)}px;animation-delay:${(Math.random() * 0.25).toFixed(2)}s;` +
          (isCoin && picUrl ? '' : `background:${COLORS[i % COLORS.length]};`) +
          (isCoin && !picUrl ? 'border-radius:50%;' : ''),
      );
      burst.append(p);
      setTimeout(() => p.remove(), 3600);
    }
  };
  /** Coins and confetti falling from the top for as long as the party lasts. */
  const rain = () => {
    if (still || closed) return;
    for (let i = 0; i < 7; i++) {
      const isCoin = i % 2 === 0;
      const size = isCoin ? 24 + Math.random() * 30 : 8 + Math.random() * 9;
      const p = isCoin && picUrl ? el('img', { src: picUrl, alt: '' }) : el('i', {});
      p.className = 'dl-ls-drop' + (isCoin ? ' is-coin' : '');
      p.setAttribute(
        'style',
        `left:${(Math.random() * 100).toFixed(1)}%;--w:${size.toFixed(0)}px;--d:${(2.2 + Math.random() * 2).toFixed(2)}s;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;--sway:${(Math.random() * 120 - 60).toFixed(0)}px;` +
          (isCoin && picUrl ? '' : `background:${COLORS[Math.floor(Math.random() * COLORS.length)]};`) +
          (isCoin && !picUrl ? 'border-radius:50%;' : ''),
      );
      root.append(p);
      setTimeout(() => p.remove(), 4400);
    }
  };

  return {
    success(link, coin) {
      play('fanfare');
      let stay = false; // the person is using the share buttons: do not close by itself
      if (coin) {
        const url = `https://dogejs.com/os/dogelaunch/#c=${coin.token}`;
        const save = el('button', { type: 'button', class: 'dl-ls-share' }, 'Save a share picture');
        save.addEventListener('click', async () => {
          stay = true;
          save.disabled = true;
          const blob = await shareCardBlob({ symbol, name: coin.name, picUrl, link: url });
          save.disabled = false;
          if (!blob) return;
          const a = el('a', { href: URL.createObjectURL(blob), download: `${symbol.replace(/[^A-Za-z0-9]+/g, '') || 'coin'}-dogelaunch.png` });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
          save.textContent = 'Saved. Wow';
        });
        const post = el('a', { class: 'dl-ls-share dl-ls-share--x', href: xPostUrl(symbol, url), target: '_blank', rel: 'noopener noreferrer' }, 'Post on X');
        post.addEventListener('click', () => {
          stay = true;
        });
        card.insertBefore(el('div', { class: 'dl-ls-shares' }, save, post), done);
      }
      if (link) card.insertBefore(el('a', { class: 'dl-ls-link', href: link.href, target: '_blank', rel: 'noopener noreferrer' }, 'View it on the block explorer'), done);
      clearInterval(tick);
      clearInterval(words);
      bar.style.width = '100%';
      root.classList.add('is-done');
      buzz([60, 40, 60, 40, 160]);
      title.textContent = `${symbol} is live!`;
      word.textContent = 'wow. such launch.';
      sub.textContent = 'Your coin is on the list. Anyone can swap it now.';
      done.hidden = false;
      confetti(110);
      later.push(window.setTimeout(() => confetti(60), 700), window.setTimeout(() => confetti(60), 1500));
      const raining = window.setInterval(rain, 450);
      later.push(window.setTimeout(() => clearInterval(raining), 12000));
      clearInterval(shouts);
      shouts = setInterval(shout, 380);
      return new Promise<void>((res) => {
        const end = () => {
          clearTimeout(auto);
          close();
          res();
        };
        const auto = setTimeout(() => {
          if (!stay) end();
        }, still ? 10000 : 15000);
        done.addEventListener('click', end, { once: true });
        done.focus();
      });
    },
    fail() {
      close();
    },
  };
}


const DOGE_COIN = '../../images/doge-gear-coin.png';

/**
 * A short party when a swap (or any other action) is done: a card in the middle says what happened and links to the
 * block explorer, while Doge coins and copies of the coin's picture fly out. Closes on the button, on Escape, on a
 * click outside, or by itself after a few seconds.
 */
export function party(o: { title: string; text: string; picUrl?: string | null; link?: { href: string } | null }): void {
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const burst = el('div', { class: 'dl-ls-burst', 'aria-hidden': 'true' });
  const ok = el('button', { type: 'button', class: 'dl-ls-go' }, 'Nice');
  const card = el(
    'div',
    { class: 'dl-ls-card dl-pt-card' },
    el('span', { class: 'dl-pt-tick', 'aria-hidden': 'true' }),
    el('p', { class: 'dl-ls-t' }, o.title),
    el('p', { class: 'dl-ls-w', 'aria-hidden': 'true' }, 'much swap. wow.'),
    el('p', { class: 'dl-ls-s dl-pt-s' }, o.text),
    o.link ? el('a', { class: 'dl-ls-link', href: o.link.href, target: '_blank', rel: 'noopener noreferrer' }, 'View it on the block explorer') : '',
    ok,
  );
  const root = el('div', { class: 'dl-pt' + (still ? ' is-still' : ''), role: 'status', 'aria-live': 'polite' }, burst, card);
  document.body.append(root);
  buzz([40, 30, 90]);
  play('coin');
  if (!still) {
    for (let i = 0; i < 70; i++) {
      const kind = i % 3; // 0: Doge coin, 1: the coin's picture (or a Doge coin), 2: confetti
      const a = Math.random() * Math.PI * 2;
      const d = 160 + Math.random() * Math.max(innerWidth, innerHeight) * 0.5;
      const size = kind === 2 ? 8 + Math.random() * 10 : 28 + Math.random() * 30;
      const src = kind === 1 && o.picUrl ? o.picUrl : DOGE_COIN;
      const p = kind === 2 ? el('i', {}) : el('img', { src, alt: '' });
      p.className = 'dl-ls-p' + (kind === 1 && o.picUrl ? ' is-coin' : '');
      p.setAttribute(
        'style',
        `--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d - 140).toFixed(0)}px;--r:${(Math.random() * 1080 - 540).toFixed(0)}deg;` +
          `--d:${(1.3 + Math.random() * 1.5).toFixed(2)}s;--w:${size.toFixed(0)}px;animation-delay:${(Math.random() * 0.2).toFixed(2)}s;` +
          (kind === 2 ? `background:${COLORS[i % COLORS.length]};` : ''),
      );
      burst.append(p);
    }
  }
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(auto);
    document.removeEventListener('keydown', onKey);
    root.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const auto = setTimeout(close, 8000);
  document.addEventListener('keydown', onKey);
  ok.addEventListener('click', close);
  root.addEventListener('click', (e) => {
    if (e.target === root) close();
  });
  ok.focus();
}
