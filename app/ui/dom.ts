/** DOM helpers for the app. Text always goes in as text nodes (shared/dom.ts `el`), never as markup. */
export { el, put, clear, copyText, setSvg } from '../../shared/dom';
import { copyText, el } from '../../shared/dom';

const NS = 'http://www.w3.org/2000/svg';

const PATHS: Record<string, string> = {
  search: 'M11 4.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13zM16 16l4 4',
  flip: 'M8 4v14l-3-3M16 20V6l3 3',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v5H5V6h5',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  wallet: 'M5 7V6a2 2 0 0 1 2-2h11v3M3 7h18v13H3zM16 13.5h2',
  coins: 'M4 6h16M4 12h16M4 18h10',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  swap: 'M4 8h13l-3-3M20 16H7l3 3',
  plus: 'M12 5v14M5 12h14',
  send: 'M4 12l16-8-6 16-3-7z',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2',
  check: 'M5 12.5l4.5 4.5L19 7',
  warn: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  back: 'M15 6l-6 6 6 6',
  gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
};

/** A stroked line icon (aria-hidden). */
export function icon(name: keyof typeof PATHS | string, cls = 'dl-ic'): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', cls);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name] ?? '');
  svg.append(p);
  return svg;
}

/** The DOGE coin badge (same drawing as the teaser's). */
export function dogeBadge(cls = 'dl-pic'): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', cls);
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', '16');
  c.setAttribute('cy', '16');
  c.setAttribute('r', '15');
  c.setAttribute('fill', '#FDC606');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', 'M12.5 9.5h3.7a6.5 6.5 0 0 1 0 13h-3.7zM10 16h6.5');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', '#2F220C');
  p.setAttribute('stroke-width', '2.6');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(c, p);
  return svg;
}

/** Visually hidden text for screen readers. */
export const vh = (text: string): HTMLSpanElement => el('span', { class: 'dl-vh' }, text);

/** A native modal dialog: focus stays inside (the page behind is inert), Escape closes, focus returns to the opener. */
export interface Sheet {
  dialog: HTMLDialogElement;
  body: HTMLElement;
  title: HTMLElement;
  open(opener?: Element | null): void;
  close(): void;
  onClose(fn: () => void): void;
}

export function sheet(id: string, titleText: string, cls = ''): Sheet {
  const title = el('h2', { id: id + '-t', class: 'dl-sheet-t' }, titleText);
  const x = el('button', { type: 'button', class: 'dl-x', 'aria-label': 'Close' }, icon('close'));
  const body = el('div', { class: 'dl-sheet-b' });
  const dialog = el('dialog', { id, class: 'dl-sheet ' + cls, 'aria-labelledby': id + '-t' }, el('div', { class: 'dl-sheet-h' }, title, x), body);
  document.body.append(dialog);
  let opener: HTMLElement | null = null;
  const closers: (() => void)[] = [];
  const close = () => {
    if (dialog.open) dialog.close();
  };
  x.addEventListener('click', close);
  dialog.addEventListener('mousedown', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('close', () => {
    for (const f of closers) f();
    const o = opener;
    opener = null;
    if (o && o.isConnected) o.focus();
  });
  return {
    dialog,
    body,
    title,
    open(o) {
      opener = (o as HTMLElement) ?? (document.activeElement as HTMLElement | null);
      if (!dialog.open) dialog.showModal();
    },
    close,
    onClose(fn) {
      closers.push(fn);
    },
  };
}

/** Button that shows a plain reason when it cannot be used (disabled + the reason as its label). */
export function setAction(btn: HTMLButtonElement, label: string, reason: string | null): void {
  btn.disabled = reason !== null;
  btn.textContent = reason ?? label;
  btn.classList.toggle('is-off', reason !== null);
}

/** Copies, then says so on the button for a moment. */
export async function copyFlash(btn: HTMLElement, text: string): Promise<void> {
  const ok = await copyText(text);
  const label = btn.getAttribute('aria-label') ?? '';
  btn.classList.add(ok ? 'is-done' : 'is-fail');
  btn.setAttribute('aria-label', ok ? 'Copied' : 'Copy failed');
  const tip = btn.querySelector('.dl-tip');
  if (tip) tip.textContent = ok ? 'Copied' : 'Press Ctrl+C';
  setTimeout(() => {
    btn.classList.remove('is-done', 'is-fail');
    btn.setAttribute('aria-label', label);
    if (tip) tip.textContent = '';
  }, 1600);
}
