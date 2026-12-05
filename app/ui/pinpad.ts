/**
 * The PIN entry: six clear boxes, one digit each. Typing moves along, backspace moves back, pasting fills all six.
 * Older wallets may have a longer PIN or a passphrase, so a small link swaps the boxes for one plain field.
 * The boxes hide what is typed without being "password" fields, so the browser does not offer to save them.
 */
import { el } from './dom';

export const PIN_LEN = 6;

export interface PinInput {
  box: HTMLElement;
  /** What was typed: the six digits, or the longer PIN or passphrase. */
  value: string;
  /** The six boxes are all filled (never true in the longer PIN / passphrase field). */
  readonly complete: boolean;
  focus(): void;
  /** True while the longer PIN / passphrase field is showing. */
  other: boolean;
  /** Called when the person swaps between the six boxes and the longer field. */
  onMode(fn: () => void): void;
  /** Called on Enter in any box. */
  onEnter(fn: () => void): void;
  /** Called on every change. */
  onChange(fn: () => void): void;
  /** Called once the sixth digit has gone in. */
  onComplete(fn: () => void): void;
}

const IGNORE = { autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-form-type': 'other' } as const;

export function pinInput(o: { id: string; label: string; hintId?: string; /** offer the longer PIN / passphrase link (default true) */ other?: boolean; otherText?: string }): PinInput {
  const enter: (() => void)[] = [];
  const change: (() => void)[] = [];
  const complete: (() => void)[] = [];
  const mode: (() => void)[] = [];
  let useOther = false;
  let shown = false;

  const boxes: HTMLInputElement[] = [];
  const row = el('div', { class: 'dl-pinrow', role: 'group', 'aria-label': o.label, 'aria-describedby': o.hintId ?? null });
  for (let i = 0; i < PIN_LEN; i++) {
    const b = el('input', { id: `${o.id}-${i + 1}`, type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '1', class: 'dl-pinbox dl-pinin', 'aria-label': `Digit ${i + 1} of ${PIN_LEN}`, ...IGNORE }) as HTMLInputElement;
    boxes.push(b);
    row.append(b);
  }
  const text = el('input', { id: o.id, type: 'text', class: 'dl-in dl-pinin dl-pinlong', 'aria-label': o.label, 'aria-describedby': o.hintId ?? null, ...IGNORE }) as HTMLInputElement;
  text.hidden = true;

  const digits = () => boxes.map((b) => b.value).join('');
  const fire = (list: (() => void)[]) => list.forEach((f) => f());
  const mark = () => boxes.forEach((b) => b.classList.toggle('is-full', b.value !== ''));

  /** Puts digits into the boxes from `start`, then moves to the next empty one. */
  const spread = (from: number, s: string) => {
    const d = s.replace(/\D/g, '');
    let i = from;
    for (const ch of d) {
      if (i >= PIN_LEN) break;
      boxes[i]!.value = ch;
      i++;
    }
    mark();
    boxes[Math.min(i, PIN_LEN - 1)]!.focus();
    fire(change);
    if (digits().length === PIN_LEN) fire(complete);
  };

  boxes.forEach((b, i) => {
    b.addEventListener('input', () => {
      const raw = b.value;
      b.value = '';
      spread(i, raw);
    });
    b.addEventListener('paste', (e) => {
      e.preventDefault();
      spread(i, e.clipboardData?.getData('text') ?? '');
    });
    b.addEventListener('focus', () => b.select());
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        fire(enter);
      } else if (e.key === 'Backspace' && b.value === '' && i > 0) {
        e.preventDefault();
        boxes[i - 1]!.value = '';
        boxes[i - 1]!.focus();
        mark();
        fire(change);
      } else if (e.key === 'ArrowLeft' && i > 0) {
        e.preventDefault();
        boxes[i - 1]!.focus();
      } else if (e.key === 'ArrowRight' && i < PIN_LEN - 1) {
        e.preventDefault();
        boxes[i + 1]!.focus();
      }
    });
    b.addEventListener('keyup', (e) => {
      if (e.key === 'Backspace' || e.key === 'Delete') {
        mark();
        fire(change);
      }
    });
  });
  text.addEventListener('input', () => fire(change));
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      fire(enter);
    }
  });

  const showBtn = el('button', { type: 'button', class: 'dl-link dl-pinshow', 'aria-pressed': 'false' }, 'Show') as HTMLButtonElement;
  showBtn.addEventListener('click', () => {
    shown = !shown;
    showBtn.textContent = shown ? 'Hide' : 'Show';
    showBtn.setAttribute('aria-pressed', String(shown));
    [...boxes, text].forEach((x) => x.classList.toggle('is-shown', shown));
  });

  const otherBtn = el('button', { type: 'button', class: 'dl-link dl-pinother' }, useOtherText(o)) as HTMLButtonElement;
  const setOther = (v: boolean) => {
    if (useOther === v) return;
    useOther = v;
    boxes.forEach((b) => (b.value = ''));
    text.value = '';
    mark();
    row.hidden = useOther;
    text.hidden = !useOther;
    otherBtn.textContent = useOther ? 'Use the 6 boxes' : useOtherText(o);
    (useOther ? text : boxes[0]!).focus();
    fire(change);
    fire(mode);
  };
  otherBtn.addEventListener('click', () => setOther(!useOther));

  const box = el(
    'div',
    { class: 'dl-field dl-pinfield' },
    el('label', { for: `${o.id}-1` }, o.label),
    row,
    text,
    el('div', { class: 'dl-pintools' }, showBtn, o.other === false ? '' : otherBtn),
  );

  const api: PinInput = {
    box,
    get value() {
      return useOther ? text.value : digits();
    },
    set value(v: string) {
      boxes.forEach((b) => (b.value = ''));
      text.value = '';
      mark();
      if (v) {
        if (useOther) text.value = v;
        else spread(0, v);
      }
    },
    get complete() {
      return !useOther && digits().length === PIN_LEN;
    },
    get other() {
      return useOther;
    },
    set other(v: boolean) {
      setOther(v);
    },
    onMode: (fn) => void mode.push(fn),
    focus() {
      (useOther ? text : (boxes.find((b) => b.value === '') ?? boxes[0]!)).focus();
    },
    onEnter: (fn) => void enter.push(fn),
    onChange: (fn) => void change.push(fn),
    onComplete: (fn) => void complete.push(fn),
  };
  return api;
}

function useOtherText(o: { otherText?: string }): string {
  return o.otherText ?? 'My PIN is longer, or a passphrase';
}
