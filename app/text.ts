/** Text helpers. Everything read from the chain is untrusted: it is cleaned here and always shown with textContent. */

// C0 and C1 controls, DEL, bidi embeddings/overrides/isolates and marks, zero-width spaces, BOM, word joiner,
// line/paragraph separators and other invisible formatting characters.
const STRIP = /[\u0000-\u001F\u007F-\u009F\u061C\u200B\u200C\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF\uFFF9-\uFFFB]/g;

/** Cleans untrusted text for display: strips controls and bidi/invisible characters, squeezes spaces, trims, caps length. */
export function cleanText(s: string, max = 400): string {
  const t = s.replace(STRIP, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(t);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : t;
}

/** Same, but keeps line breaks (for descriptions). */
export function cleanMultiline(s: string, max = 400): string {
  return s
    .split(/\r\n|\r|\n/)
    .map((l) => cleanText(l, max))
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
    .join('\n')
    .trim()
    .slice(0, max * 2);
}

const enc = new TextEncoder();

/** UTF-8 byte length (what the contract counts). */
export function utf8Len(s: string): number {
  return enc.encode(s).length;
}

/** True if the string has a character the contract refuses in a name or ticker (below 0x20, or 0x7f). */
export function hasControl(s: string): boolean {
  return /[\u0000-\u001F\u007F]/.test(s);
}

export interface LabelCheck {
  ok: boolean;
  bytes: number;
  reason: string;
}

/** Checks a name/ticker/description against the contract's byte limits. */
export function checkLabel(s: string, what: string, min: number, max: number, label = true): LabelCheck {
  const bytes = utf8Len(s);
  if (bytes < min) return { ok: false, bytes, reason: `Add a ${what}` };
  if (bytes > max) return { ok: false, bytes, reason: `The ${what} is too long (${bytes} of ${max} bytes)` };
  if (label && hasControl(s)) return { ok: false, bytes, reason: `The ${what} has a character that is not allowed` };
  if (label && s.trim() !== s) return { ok: false, bytes, reason: `Remove the spaces at the start or end of the ${what}` };
  return { ok: true, bytes, reason: '' };
}

/** 0x1234…abcd */
export function shortAddr(a: string): string {
  return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a;
}

/** Last 4 hex digits, for "…abcd" next to a coin. */
export function addrTail(a: string): string {
  return '…' + a.slice(-4);
}

/** Key for look-alike checks: cleaned, NFKC, lower case, inner spaces removed. */
export function lookKey(s: string): string {
  return cleanText(s, 64).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

export interface NamedCoin {
  token: string;
  name: string;
  symbol: string;
  index: number; // launch order, 0 = oldest
}

/**
 * Coins that share a name or ticker (case-insensitive, after cleaning) with an OLDER coin. Returns the set of token
 * addresses (lower case) that should show the "Look-alike name" note.
 */
export function lookAlikes(coins: NamedCoin[]): Set<string> {
  const sorted = [...coins].sort((a, b) => a.index - b.index);
  const names = new Set<string>();
  const syms = new Set<string>();
  const out = new Set<string>();
  for (const c of sorted) {
    const n = lookKey(c.name);
    const s = lookKey(c.symbol);
    if ((n && names.has(n)) || (s && syms.has(s))) out.add(c.token.toLowerCase());
    if (n) names.add(n);
    if (s) syms.add(s);
  }
  return out;
}

/** "now", "42s", "5m", "3h", "2d", "8w" */
export function age(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 10) return 'now';
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 86400 * 7 * 8) return Math.floor(s / 86400) + 'd';
  return Math.floor(s / (86400 * 7)) + 'w';
}

/** "made 2 minutes ago" style. */
export function agoWords(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return unit(Math.floor(s / 60), 'minute');
  if (s < 86400) return unit(Math.floor(s / 3600), 'hour');
  return unit(Math.floor(s / 86400), 'day');
}

/** Words that this app never uses in its own text. Checked by a test over the UI strings. */
export const BANNED_WORDS = ['moon', 'gains', 'profit', 'pump', '100x', 'invest', 'get rich'];
