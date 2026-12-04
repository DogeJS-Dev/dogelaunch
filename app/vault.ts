/**
 * The built-in wallet's storage. The 12-word recovery phrase is encrypted with WebCrypto:
 * PBKDF2-SHA-256 (random 16-byte salt) -> AES-256-GCM (random 12-byte nonce, the address as additional data).
 * Iterations: 11,000,000 for a PIN of digits (a 6-digit PIN has only a million guesses, so each one must be slow; the
 * same count as the DogeJS Wallet, about 2 s on a laptop), 600,000 for a passphrase. Only the ciphertext, salt, nonce,
 * iteration count and address are stored. Nothing here logs or sends anything.
 */
import { sha256 } from 'viem';
import { english } from 'viem/accounts';

export const VAULT_KEY = 'dogelaunch.wallet.v1';
export const ITERATIONS = 600_000; // passphrases, and the least ever accepted
export const PIN_ITERATIONS = 11_000_000; // PINs made of digits only
export const MAX_ITERATIONS = 40_000_000; // a damaged or hostile stored count cannot freeze the page for long

/** The iteration count for a new vault with this PIN or passphrase. */
export function iterationsFor(pin: string): number {
  return /^\d+$/.test(pin) ? PIN_ITERATIONS : ITERATIONS;
}

export interface Vault {
  v: 1;
  address: string;
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  salt: string; // base64
  nonce: string; // base64
  ciphertext: string; // base64
  backedUp: boolean;
}

const b64 = (b: Uint8Array): string => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pin: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypts the phrase. `iterations` can only be raised above what the PIN needs, never lowered. */
export async function encryptPhrase(phrase: string, pin: string, address: string, iterations = 0): Promise<Vault> {
  const its = Math.min(MAX_ITERATIONS, Math.max(iterations, iterationsFor(pin)));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pin, salt, its);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: new TextEncoder().encode(address.toLowerCase()) },
      key,
      new TextEncoder().encode(phrase),
    ),
  );
  return { v: 1, address, kdf: 'PBKDF2-SHA-256', iterations: its, salt: b64(salt), nonce: b64(nonce), ciphertext: b64(ct), backedUp: false };
}

/** Decrypts the phrase, or throws "wrong-pin" (a wrong PIN and a changed ciphertext look the same to AES-GCM). */
export async function decryptPhrase(v: Vault, pin: string): Promise<string> {
  try {
    const key = await deriveKey(pin, unb64(v.salt), v.iterations);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(v.nonce) as BufferSource, additionalData: new TextEncoder().encode(v.address.toLowerCase()) },
      key,
      unb64(v.ciphertext) as BufferSource,
    );
    return new TextDecoder().decode(pt);
  } catch {
    throw new Error('wrong-pin');
  }
}

/** Reads and shape-checks a stored vault; null if missing or damaged. */
export function parseVault(raw: string | null): Vault | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Vault>;
    if (
      v.v === 1 &&
      typeof v.address === 'string' &&
      /^0x[0-9a-fA-F]{40}$/.test(v.address) &&
      v.kdf === 'PBKDF2-SHA-256' &&
      typeof v.iterations === 'number' &&
      v.iterations >= ITERATIONS &&
      v.iterations <= MAX_ITERATIONS &&
      typeof v.salt === 'string' &&
      typeof v.nonce === 'string' &&
      typeof v.ciphertext === 'string'
    )
      return { ...(v as Vault), backedUp: v.backedUp === true };
  } catch {
    /* damaged */
  }
  return null;
}

// ---------------------------------------------------------------- PIN rules

export interface PinCheck {
  ok: boolean;
  level: 0 | 1 | 2 | 3; // 0 not allowed, 1 weak, 2 fair, 3 strong
  hint: string;
}

const COMMON = ['123456', '1234567', '12345678', '123456789', '1234567890', '654321', '111111', '000000', '121212', '123123', 'password', 'passw0rd', 'qwertyui', 'iloveyou', 'dogecoin', 'password1'];

/** 6+ digits, or a passphrase of 8+ characters. Gives a plain strength hint. */
export function checkPin(pin: string): PinCheck {
  if (pin === '') return { ok: false, level: 0, hint: 'At least 6 digits, or a passphrase of 8 or more characters' };
  const digits = /^\d+$/.test(pin);
  if (digits && pin.length < 6) return { ok: false, level: 0, hint: 'At least 6 digits' };
  if (!digits && pin.length < 8) return { ok: false, level: 0, hint: 'A passphrase needs 8 or more characters' };
  const lower = pin.toLowerCase();
  const allSame = /^(.)\1+$/.test(pin);
  const seq = digits && ('01234567890'.includes(pin) || '09876543210'.includes(pin));
  if (COMMON.includes(lower) || allSame || seq) return { ok: false, level: 0, hint: 'Too easy to guess. Try something less obvious' };
  if (digits) return pin.length >= 10 ? { ok: true, level: 2, hint: 'Fair. A passphrase would be stronger' } : { ok: true, level: 1, hint: 'OK for test coins. Longer is stronger' };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(pin)).length;
  if (pin.length >= 14 || (pin.length >= 10 && kinds >= 3)) return { ok: true, level: 3, hint: 'Strong' };
  return { ok: true, level: 2, hint: 'Fair. A few more words make it stronger' };
}

/** Seconds to wait after `fails` wrong PINs in a row: none for the first two, then 2, 4, 8 … up to 5 minutes. */
export function pinDelay(fails: number): number {
  if (fails < 3) return 0;
  return Math.min(300, 2 ** (fails - 2));
}

// ---------------------------------------------------------------- recovery phrase check

/** Normalises a typed phrase: lower case, single spaces. */
export function normalizePhrase(s: string): string {
  return s.normalize('NFKD').toLowerCase().trim().split(/\s+/).join(' ');
}

/** BIP-39 check of a 12-word English phrase (words and checksum). Returns a plain reason when it is not valid. */
export function checkPhrase(s: string): { ok: boolean; reason: string } {
  const words = normalizePhrase(s).split(' ').filter(Boolean);
  if (words.length !== 12) return { ok: false, reason: `A recovery phrase has 12 words (this has ${words.length})` };
  const idx: number[] = [];
  for (const w of words) {
    const i = english.indexOf(w);
    if (i < 0) return { ok: false, reason: `"${w.slice(0, 12)}" is not a recovery phrase word` };
    idx.push(i);
  }
  // 12 words = 132 bits = 128 bits of entropy + 4 bits of checksum
  let bits = '';
  for (const i of idx) bits += i.toString(2).padStart(11, '0');
  const entropy = new Uint8Array(16);
  for (let i = 0; i < 16; i++) entropy[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const hash = sha256(entropy, 'bytes');
  const want = (hash[0]! >> 4).toString(2).padStart(4, '0');
  if (bits.slice(128) !== want) return { ok: false, reason: 'These words do not form a valid recovery phrase. Check each word' };
  return { ok: true, reason: '' };
}
