/** Activity toasts: pending, then confirmed or failed, with an explorer link. Announced politely to screen readers. */
import { el, icon } from './dom';

export interface Toast {
  set(kind: 'pending' | 'ok' | 'fail' | 'info', text: string, link?: { href: string; label: string } | null): void;
  close(): void;
}

let host: HTMLElement | null = null;

export function toastHost(): HTMLElement {
  if (!host) {
    host = el('div', { class: 'dl-toasts', id: 'dl-toasts', role: 'status', 'aria-live': 'polite', 'aria-relevant': 'additions text' });
    document.body.append(host);
  }
  return host;
}

export function toast(kind: 'pending' | 'ok' | 'fail' | 'info', text: string, link?: { href: string; label: string } | null): Toast {
  const msg = el('p', { class: 'dl-toast-m' });
  const x = el('button', { type: 'button', class: 'dl-toast-x', 'aria-label': 'Dismiss' }, icon('close'));
  const box = el('div', { class: 'dl-toast' }, el('span', { class: 'dl-toast-i', 'aria-hidden': 'true' }), msg, x);
  let timer = 0;
  const t: Toast = {
    set(k, txt, lnk) {
      box.dataset['kind'] = k;
      msg.replaceChildren(txt);
      if (lnk) msg.append(' ', el('a', { href: lnk.href, target: '_blank', rel: 'noopener noreferrer' }, lnk.label, el('span', { class: 'dl-vh' }, ' (opens in a new tab)')));
      clearTimeout(timer);
      if (k === 'ok' || k === 'info') timer = window.setTimeout(() => t.close(), 9000);
    },
    close() {
      clearTimeout(timer);
      box.classList.add('is-out');
      setTimeout(() => box.remove(), 250);
    },
  };
  x.addEventListener('click', () => t.close());
  t.set(kind, text, link);
  toastHost().prepend(box);
  return t;
}
