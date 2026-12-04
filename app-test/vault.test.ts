import { describe, expect, it } from 'vitest';
import { english, generateMnemonic, mnemonicToAccount } from 'viem/accounts';
import { checkPhrase, checkPin, decryptPhrase, encryptPhrase, ITERATIONS, iterationsFor, MAX_ITERATIONS, parseVault, pinDelay, PIN_ITERATIONS } from '../app/vault';

const PHRASE = 'test test test test test test test test test test test junk';
const ADDR = mnemonicToAccount(PHRASE).address;

const PASS = 'much wow such coin';

describe('vault', () => {
  it('a PIN of digits gets 11,000,000 iterations and still opens', async () => {
    expect(iterationsFor('493817')).toBe(PIN_ITERATIONS);
    expect(iterationsFor(PASS)).toBe(ITERATIONS);
    const v = await encryptPhrase(PHRASE, '493817', ADDR);
    expect(v.iterations).toBe(11_000_000);
    expect(await decryptPhrase(v, '493817')).toBe(PHRASE);
  });
  it('round trip with the right passphrase; stores no plain text', async () => {
    const v = await encryptPhrase(PHRASE, PASS, ADDR);
    expect(v.iterations).toBeGreaterThanOrEqual(600_000);
    expect(atob(v.salt)).toHaveLength(16);
    expect(atob(v.nonce)).toHaveLength(12);
    const stored = JSON.stringify(v);
    expect(stored).not.toContain('test test');
    expect(stored).not.toContain('junk');
    expect(parseVault(stored)).toEqual(v);
    expect(await decryptPhrase(v, PASS)).toBe(PHRASE);
  });
  it('a wrong PIN fails', async () => {
    const v = await encryptPhrase(PHRASE, PASS, ADDR);
    await expect(decryptPhrase(v, 'much wow such coins')).rejects.toThrow('wrong-pin');
  });
  it('a changed ciphertext, nonce or address fails', async () => {
    const v = await encryptPhrase(PHRASE, PASS, ADDR);
    const ct = Uint8Array.from(atob(v.ciphertext), (c) => c.charCodeAt(0));
    ct[3]! ^= 1;
    const bad = { ...v, ciphertext: btoa(String.fromCharCode(...ct)) };
    await expect(decryptPhrase(bad, PASS)).rejects.toThrow('wrong-pin');
    const n = Uint8Array.from(atob(v.nonce), (c) => c.charCodeAt(0));
    n[0]! ^= 1;
    await expect(decryptPhrase({ ...v, nonce: btoa(String.fromCharCode(...n)) }, PASS)).rejects.toThrow('wrong-pin');
    await expect(decryptPhrase({ ...v, address: '0x0000000000000000000000000000000000000001' }, PASS)).rejects.toThrow('wrong-pin');
  });
  it('never uses fewer than 600,000 iterations; refuses weaker or absurd stored vaults', async () => {
    const v = await encryptPhrase(PHRASE, PASS, ADDR, 1000);
    expect(v.iterations).toBe(ITERATIONS);
    expect(parseVault(JSON.stringify({ ...v, iterations: 1000 }))).toBeNull();
    expect(parseVault(JSON.stringify({ ...v, iterations: MAX_ITERATIONS + 1 }))).toBeNull();
    expect(parseVault('{not json')).toBeNull();
    expect(parseVault(null)).toBeNull();
  });
});

describe('PIN rules and delays', () => {
  it('rules', () => {
    expect(checkPin('12345').ok).toBe(false);
    expect(checkPin('123456').ok).toBe(false); // too obvious
    expect(checkPin('111111').ok).toBe(false);
    expect(checkPin('493817')).toMatchObject({ ok: true, level: 1 });
    expect(checkPin('4938172650')).toMatchObject({ ok: true, level: 2 });
    expect(checkPin('short')).toMatchObject({ ok: false });
    expect(checkPin('password')).toMatchObject({ ok: false });
    expect(checkPin('much wow such coin')).toMatchObject({ ok: true, level: 3 });
  });
  it('growing delay', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(pinDelay)).toEqual([0, 0, 2, 4, 8, 16, 300]);
  });
});

describe('recovery phrase check', () => {
  it('accepts valid phrases, also generated ones', () => {
    expect(checkPhrase(PHRASE).ok).toBe(true);
    expect(checkPhrase('  TEST test  test test test test test test test test test junk ').ok).toBe(true);
    for (let i = 0; i < 20; i++) expect(checkPhrase(generateMnemonic(english)).ok).toBe(true);
  });
  it('refuses wrong count, unknown words and bad checksum', () => {
    expect(checkPhrase('test test test').ok).toBe(false);
    expect(checkPhrase(PHRASE.replace('junk', 'doge')).ok).toBe(false);
    expect(checkPhrase(PHRASE.replace('junk', 'test')).ok).toBe(false);
  });
});
