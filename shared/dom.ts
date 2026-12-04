/** Small DOM helpers shared by the Shop, Links and Watch pages. Text is always added as text nodes, never as markup. */
type Child = Node | string | null | undefined | false;
type Props = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;

/** Tiny element builder. Keys starting with "on" are event listeners; everything else is an attribute (true = empty attribute). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') node.className = String(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  put(node, ...children);
  return node;
}

/** Appends children, skipping null and false. */
export function put(node: Element, ...children: Child[]): void {
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(typeof c === 'string' ? document.createTextNode(c) : c);
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const n = document.getElementById(id);
  if (!n) throw new Error('missing #' + id);
  return n as T;
}

/** Copies text. Uses the clipboard API, then a hidden textarea; resolves false when both fail. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall through */
  }
  try {
    const ta = el('textarea', { 'aria-hidden': 'true', tabindex: '-1', readonly: true, class: 'ap-offscreen' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Offers text as a file download. */
export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name, class: 'ap-offscreen' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Puts our own generated QR svg markup (never user data) into a host. */
export function setSvg(host: Element, svg: string): void {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  host.replaceChildren(document.importNode(doc.documentElement, true));
}

/** Briefly changes a button's text and marks it done (green, `.is-done`). */
export function flashButton(btn: HTMLElement, text: string, ok: boolean, ms = 2200): void {
  const prev = btn.dataset['label'] ?? btn.textContent ?? '';
  btn.dataset['label'] = prev;
  btn.textContent = text;
  btn.classList.toggle('is-done', ok);
  const t = Number(btn.dataset['timer'] ?? 0);
  if (t) clearTimeout(t);
  btn.dataset['timer'] = String(
    setTimeout(() => {
      btn.textContent = btn.dataset['label'] ?? prev;
      btn.classList.remove('is-done');
    }, ms),
  );
}

/** The one wording for copy buttons: "Copied" when it worked, a hint when the browser refused. */
export async function copyWithFlash(btn: HTMLElement, text: string): Promise<boolean> {
  const ok = await copyText(text);
  flashButton(btn, ok ? 'Copied' : 'Press Ctrl+C to copy', ok);
  return ok;
}

export interface Modal {
  dialog: HTMLDialogElement;
  head: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  open(opener?: Element | null): void;
  close(): void;
}

/** A native modal dialog in the site's modal kit: X button, Escape, backdrop click, focus returned to the opener. */
export function makeModal(id: string, title: string, wide = false): Modal {
  const body = el('div', { class: 'm-body' });
  const foot = el('div', { class: 'm-foot' });
  const closeBtn = el('button', { type: 'button', class: 'm-x', 'aria-label': 'Close' }, '×');
  const head = el('div', { class: 'm-head' }, el('h3', { id: id + '-title' }, title), closeBtn);
  const dialog = el('dialog', { class: 'u-modal' + (wide ? ' wide' : ''), id, 'aria-labelledby': id + '-title' }, head, body, foot);
  let opener: Element | null = null;
  const close = () => {
    if (dialog.open) dialog.close();
  };
  closeBtn.addEventListener('click', close);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('close', () => {
    const o = opener as HTMLElement | null;
    opener = null;
    if (o && o.isConnected && typeof o.focus === 'function') o.focus();
  });
  return {
    dialog,
    head,
    body,
    foot,
    open(o) {
      opener = o ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      if (!dialog.open) dialog.showModal();
    },
    close,
  };
}

/** Wires a static <dialog class="u-modal">: opens from the given buttons; closes on the X (`[data-close]`, `.m-x`), Escape and the backdrop; returns focus to the opener. */
export function wireDialog(dialog: HTMLDialogElement, openers: Element[]): { open(opener?: Element | null): void; close(): void } {
  let last: Element | null = null;
  const close = () => {
    if (dialog.open) dialog.close();
  };
  const open = (o?: Element | null) => {
    last = o ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (!dialog.open) dialog.showModal();
  };
  dialog.querySelectorAll('[data-close], .m-x').forEach((b) => b.addEventListener('click', close));
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('close', () => {
    const o = last as HTMLElement | null;
    last = null;
    if (o && o.isConnected && typeof o.focus === 'function') o.focus();
  });
  for (const o of openers) o.addEventListener('click', () => open(o));
  return { open, close };
}

const GEAR_PATH =
  'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z';

/** The quiet gear button, labelled "Advanced" (or `label`). Style: `.ap-gear` in apps.css. */
export function gearButton(id: string, onclick: (e: Event) => void, label = 'Advanced'): HTMLButtonElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  c.setAttribute('cx', '12');
  c.setAttribute('cy', '12');
  c.setAttribute('r', '3');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', GEAR_PATH);
  svg.append(c, p);
  const b = el('button', { type: 'button', class: 'ap-gear', id, onclick });
  b.append(svg, document.createTextNode(label));
  return b;
}

/** Offers a Blob as a file download. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name, class: 'ap-offscreen' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
