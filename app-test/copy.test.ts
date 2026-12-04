import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANNED_WORDS } from '../app/text';

const ROOT = join(__dirname, '..', 'app');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|html|css|js)$/.test(p) ? [p] : [];
  });
}
/** The words people read: string literals in the code, and the page's own text. */
function uiText(p: string): string[] {
  const src = readFileSync(p, 'utf8');
  if (p.endsWith('.html')) return [src.replace(/<[^>]+>/g, ' ')];
  if (p.endsWith('.css')) return [];
  return [...src.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

describe('app copy', () => {
  const all = files(ROOT);
  it('scans the app files', () => expect(all.length).toBeGreaterThan(15));
  it('no em dashes anywhere', () => {
    for (const f of all) expect(readFileSync(f, 'utf8').includes('—'), f).toBe(false);
  });
  it('no price-hype words in what people read', () => {
    const re = new RegExp('\\b(' + BANNED_WORDS.map((w) => w.replace(/ /g, '\\s+')).join('|') + ')\\w*', 'i');
    for (const f of all) {
      if (f.endsWith('text.ts')) continue; // the list itself
      for (const s of uiText(f)) expect(re.exec(s)?.[0] ?? null, `${f}: ${s.slice(0, 80)}`).toBeNull();
    }
  });
  it('never builds markup from strings', () => {
    for (const f of all.filter((x) => x.endsWith('.ts'))) {
      const src = readFileSync(f, 'utf8');
      expect(/\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(src), f).toBe(false);
      expect(/console\.(log|info|debug)\(/.test(src), f).toBe(false);
    }
  });
});
