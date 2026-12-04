/** Coin pictures: a checked image from the coin's launch log, or a letter badge. */
import { el } from './dom';
import type { Coin, State } from './state';

const COLORS = ['#FDC606', '#FF8A3D', '#FF6FB1', '#3EE0A8', '#9B6BFF', '#4D7CFF', '#FFD84D', '#7FD8FF', '#B9E769', '#FF5A5F', '#FFB3D1'];

function hashColor(addr: string): string {
  let h = 0;
  for (let i = 2; i < addr.length; i++) h = (h * 31 + addr.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length]!;
}

/** A letter badge for a coin without a valid picture. */
export function letterBadge(symbol: string, addr: string, cls: string): HTMLElement {
  const first = (Array.from(symbol.trim())[0] ?? '?').toUpperCase();
  const b = el('span', { class: cls + ' dl-letter', 'aria-hidden': 'true' }, first);
  b.style.setProperty('--c', hashColor(addr));
  return b;
}

function fill(host: HTMLElement, state: State, c: Coin): void {
  const m = state.meta.get(c.token.toLowerCase());
  host.replaceChildren(m?.url ? el('img', { src: m.url, alt: '', width: 96, height: 96, decoding: 'async', draggable: 'false' }) : letterBadge(c.dSymbol, c.token, 'dl-letter-in'));
}

/** A picture slot that upgrades itself when the coin's picture arrives. */
export function coinPic(state: State, c: Coin, cls = 'dl-pic'): HTMLElement {
  const host = el('span', { class: cls, 'data-pic': c.token.toLowerCase(), 'aria-hidden': 'true' });
  fill(host, state, c);
  return host;
}

/** Called on the 'meta' event: refreshes every picture slot of that coin. */
export function refreshPics(state: State, token: string): void {
  const c = state.coin(token);
  if (!c) return;
  document.querySelectorAll<HTMLElement>(`[data-pic="${token.toLowerCase().replace(/[^0-9a-fx]/g, '')}"]`).forEach((h) => fill(h, state, c));
}
