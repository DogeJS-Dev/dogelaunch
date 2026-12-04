/** "About": a short, playful tour of DogeLaunch, one idea per page, with Back / Next. */
import { formatAmount } from '../money';
import { el, sheet, type Sheet } from './dom';
import type { State } from './state';

interface Page {
  art: string; // which little scene to draw
  title: string;
  shout: string; // one Doge-speak line
  text: string;
  points?: string[];
}

const ICON = '../../images/dogelaunch-icon.webp';
const ROCKET = '../../images/world/mydoge-rocket.webp';
const COIN = '../../images/doge-gear-coin.png';

function scene(kind: string): HTMLElement {
  const img = (src: string, cls: string) => el('img', { src, alt: '', class: cls, draggable: 'false' });
  const box = el('div', { class: 'dl-ab-art dl-ab-art--' + kind, 'aria-hidden': 'true' });
  if (kind === 'hello') box.append(el('span', { class: 'dl-ab-rays' }), img(ICON, 'dl-ab-logo'), el('span', { class: 'dl-ab-word w1' }, 'wow'), el('span', { class: 'dl-ab-word w2' }, 'much launch'), el('span', { class: 'dl-ab-word w3' }, 'very swap'));
  else if (kind === 'coin') box.append(img(COIN, 'dl-ab-coin c1'), img(COIN, 'dl-ab-coin c2'), img(COIN, 'dl-ab-coin c3'), el('span', { class: 'dl-ab-pool' }, el('i', {}), el('b', {}, '1,000,000,000')));
  else if (kind === 'launch') box.append(el('span', { class: 'dl-ab-stars' }), el('span', { class: 'dl-ab-luna' }, el('i', {}), el('i', {}), el('i', {})), el('span', { class: 'dl-ab-rocket' }, img(ROCKET, ''), el('i', {})));
  else if (kind === 'swap') box.append(img(COIN, 'dl-ab-orb o1'), img(ICON, 'dl-ab-orb o2'), el('span', { class: 'dl-ab-arrows' }, '⇄'));
  else if (kind === 'wallet') box.append(el('span', { class: 'dl-ab-lock' }, el('i', {})), el('span', { class: 'dl-ab-words' }, ...Array.from({ length: 12 }, (_, i) => el('i', { style: `animation-delay:${(i * 0.12).toFixed(2)}s` }, String(i + 1)))));
  else if (kind === 'chart') {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 300 120');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M6 96 L40 88 L64 92 L92 60 L120 70 L150 40 L178 52 L210 22 L240 34 L294 14');
    p.setAttribute('class', 'dl-ab-line');
    p.setAttribute('pathLength', '1');
    svg.append(p);
    box.append(svg, el('span', { class: 'dl-ab-badge bh' }, 'H'), el('span', { class: 'dl-ab-badge bl' }, 'L'));
  } else box.append(img(ICON, 'dl-ab-logo dl-ab-logo--calm'), el('span', { class: 'dl-ab-heart h1' }, '♥'), el('span', { class: 'dl-ab-heart h2' }, '♥'), el('span', { class: 'dl-ab-heart h3' }, '♥'));
  return box;
}

export function makeAbout(state: State): (opener?: Element | null) => void {
  let sh: Sheet | null = null;
  let at = 0;
  return (opener) => {
    if (!sh) {
      sh = sheet('dl-about', 'About DogeLaunch', 'dl-aboutsheet');
      const ex = state.cfg.explorer.replace(/\/+$/, '');
      const fee = Number(state.market.feeBps) / 100;
      const cut = Number(state.market.protocolBps ?? 0n) / 100;
      const lfee = state.market.launchFee ?? 0n;
      const pages: Page[] = [
        { art: 'hello', title: 'Welcome to DogeLaunch', shout: 'much launch. very swap. wow.', text: 'Make a fun coin in one click, then swap it for DOGE. It runs on DogeOS, a new network built on Dogecoin, and it is open source.', points: ['Right now this is the testnet: every coin and every DOGE here is a test coin with no value.', 'Fun coins, no promised value. Just for the wow.'] },
        { art: 'coin', title: 'How a coin works', shout: 'so simple. many fair.', text: 'Every coin is made the same way, and nobody is in charge of it.', points: ['Fixed supply: 1,000,000,000. Nobody can make more.', 'No owner, no admin, no special keys.', 'All of a new coin starts in one shared pool.'] },
        { art: 'launch', title: 'Launch your own', shout: 'very rocket.', text: 'Pick a name, a ticker and a picture, then press Launch. A few seconds later your coin is on the list.', points: [lfee > 0n ? `Listing costs ${formatAmount(lfee)} DOGE plus the network fee. That keeps spam off the list.` : 'On the testnet, launching costs only the network fee. On the real network there will be a small listing fee to keep spam off the list.', 'Pictures are kept small, because a picture adds to that fee.', 'You can buy a little of your own coin as you launch it.'] },
        { art: 'swap', title: 'Swap in one step', shout: 'such trade.', text: 'Swap DOGE for a coin, a coin for DOGE, or one coin for another. The price moves only when people swap.', points: ['Buying moves the price up. Selling moves it down.', cut > 0 ? `Each swap pays a ${fee}% fee: ${+(fee - cut).toFixed(2)}% stays in that coin's pool and ${cut}% goes into much fun DogeJS development.` : `Each swap pays a ${fee ? fee + '%' : 'small'} fee. On the testnet it all stays in that coin's pool; on the real network half of it will go into much fun DogeJS development.`, 'You always see the least you will get before you confirm.'] },
        { art: 'wallet', title: 'Your wallet, your keys', shout: 'write the 12 words. much safe.', text: 'The built-in wallet lives only in this browser, locked with your PIN.', points: ['Write down its 12 words. They are the only way to get it back.', 'Nobody at DogeJS can see or reset it.', 'Rather use your own wallet? MyDoge and MetaMask work too.'] },
        { art: 'chart', title: 'The chart, in plain words', shout: 'very read.', text: 'Under each chart DogeLaunch says what the chart is doing: direction, momentum, range and key levels.', points: ['It describes the chart as it is. It is never advice.', 'Switch the marks on the chart on or off.', 'Want less? Tap "Simple mode". Want a smooth line? Tap "Line".'] },
        { art: 'kind', title: 'Keep it friendly', shout: 'do only good everyday.', text: 'Fun coins only. Nothing hateful, sexual or illegal.', points: ['Coins that break this are hidden from DogeLaunch.', 'See one? Use the "Report" link next to the coin.'] },
      ];
      const stage = el('div', { class: 'dl-ab-stage' });
      const dots = pages.map((_, i) => el('button', { type: 'button', class: 'dl-ab-dot', 'aria-label': `Page ${i + 1} of ${pages.length}` }));
      const back = el('button', { type: 'button', class: 'dl-btn dl-ab-back' }, 'Back');
      const next = el('button', { type: 'button', class: 'dl-go dl-ab-next' }, 'Next');
      const links = el(
        'p',
        { class: 'dl-about-links' },
        el('a', { href: '../' }, 'What is DogeOS?'),
        state.cfg.park && ex ? el('a', { href: `${ex}/address/${state.cfg.park}`, target: '_blank', rel: 'noopener noreferrer' }, 'The contract on the block explorer') : '',
        el('a', { href: 'https://github.com/DogeJS-Dev/dogelaunch', target: '_blank', rel: 'noopener noreferrer' }, 'The code on GitHub'),
        el('a', { href: 'https://dogejs.com/' }, 'DogeJS'),
        el('a', { href: 'mailto:hello@dogejs.com' }, 'hello@dogejs.com'),
      );
      const show = (i: number, focus = false) => {
        at = Math.max(0, Math.min(pages.length - 1, i));
        const p = pages[at]!;
        const last = at === pages.length - 1;
        stage.replaceChildren(
          scene(p.art),
          el('p', { class: 'dl-ab-n' }, `${at + 1} of ${pages.length}`),
          el('h3', { class: 'dl-ab-h', tabindex: '-1' }, p.title),
          el('p', { class: 'dl-ab-shout', 'aria-hidden': 'true' }, p.shout),
          el('p', { class: 'dl-ab-p' }, p.text),
          p.points ? el('ul', { class: 'dl-ab-ul' }, ...p.points.map((t) => el('li', {}, t))) : '',
          last ? links : '',
        );
        dots.forEach((d, k) => d.setAttribute('aria-current', k === at ? 'true' : 'false'));
        back.disabled = at === 0;
        next.textContent = last ? "Let's go! Wow" : 'Next';
        if (focus) stage.querySelector<HTMLElement>('.dl-ab-h')?.focus();
      };
      dots.forEach((d, i) => d.addEventListener('click', () => show(i, true)));
      back.addEventListener('click', () => show(at - 1, true));
      next.addEventListener('click', () => (at === pages.length - 1 ? sh!.close() : show(at + 1, true)));
      sh.dialog.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') show(at + 1, true);
        if (e.key === 'ArrowLeft') show(at - 1, true);
      });
      sh.body.append(stage, el('div', { class: 'dl-ab-nav' }, back, el('div', { class: 'dl-ab-dots' }, ...dots), next));
      sh.onClose(() => show(0));
      show(0);
    }
    sh.open(opener ?? null);
  };
}
