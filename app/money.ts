/** Amounts are bigint wei everywhere. Parsing and formatting use exact string maths, never floating point. */

export const WEI = 10n ** 18n;

export type ParseResult = { ok: true; value: bigint } | { ok: false; reason: string };

/** Parses a decimal string typed by a person ("10", "0.5", ".5", "1.") into wei. Empty is "Enter an amount". */
export function parseAmount(input: string, decimals = 18): ParseResult {
  const s = input.trim();
  if (s === '') return { ok: false, reason: 'Enter an amount' };
  if (s.includes(',')) return { ok: false, reason: 'Use a dot for decimals and no commas' };
  if (!/^\d*\.?\d*$/.test(s) || s === '.') return { ok: false, reason: 'Numbers only, please' };
  const [whole = '', frac = ''] = s.split('.');
  if (frac.length > decimals) return { ok: false, reason: `At most ${decimals} decimals` };
  if (whole.replace(/^0+/, '').length > 30) return { ok: false, reason: 'That number is too big' };
  const value = BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  return { ok: true, value };
}

/** Every digit, trailing zeros trimmed: 1500000000000000000n -> "1.5". */
export function formatExact(wei: bigint, decimals = 18): string {
  const neg = wei < 0n;
  const v = neg ? -wei : wei;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + whole.toString() + (frac ? '.' + frac : '');
}

/** Adds thousands separators to a string of digits. */
export function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Short display of an amount, always rounded DOWN (so "at least" lines never overstate):
 *  >= 1000: whole number with commas ("2,341,902")
 *  >= 1: up to `frac` decimals ("10.25")
 *  < 1: `sig` significant digits ("0.000003012")
 */
export function formatAmount(wei: bigint, opts: { decimals?: number; frac?: number; sig?: number } = {}): string {
  const decimals = opts.decimals ?? 18;
  const fracMax = opts.frac ?? 4;
  const sig = opts.sig ?? 4;
  if (wei < 0n) return '-' + formatAmount(-wei, opts);
  if (wei === 0n) return '0';
  const base = 10n ** BigInt(decimals);
  const whole = wei / base;
  const fracDigits = (wei % base).toString().padStart(decimals, '0');
  if (whole >= 1000n) return groupDigits(whole.toString());
  if (whole >= 1n) {
    const f = fracDigits.slice(0, fracMax).replace(/0+$/, '');
    return whole.toString() + (f ? '.' + f : '');
  }
  const lead = fracDigits.search(/[1-9]/);
  const f = fracDigits.slice(0, lead + sig).replace(/0+$/, '');
  return '0.' + f;
}

/** Compact form for big token amounts in tight spots: 2.34M, 1.2B (rounded down). */
export function formatCompact(wei: bigint, decimals = 18): string {
  const whole = wei / 10n ** BigInt(decimals);
  const units: [bigint, string][] = [[10n ** 9n, 'B'], [10n ** 6n, 'M'], [10n ** 3n, 'K']];
  for (const [u, s] of units) {
    if (whole >= u) {
      const x100 = (whole * 100n) / u;
      const i = x100 / 100n;
      const f = (x100 % 100n).toString().padStart(2, '0').replace(/0+$/, '');
      return (i >= 100n ? i.toString() : i.toString() + (f ? '.' + f : '')) + s;
    }
  }
  return formatAmount(wei, { decimals });
}

/** a * num / den, rounded down. */
export function mulDiv(a: bigint, num: bigint, den: bigint): bigint {
  return (a * num) / den;
}

/** Percent change from `a` to `b` in basis points (signed), or null if `a` is 0. */
export function changeBps(a: bigint, b: bigint): bigint | null {
  if (a === 0n) return null;
  return ((b - a) * 10000n) / a;
}

/** "+4.20%", "-0.60%", "0.00%" from signed basis points. */
export function formatBps(bps: bigint): string {
  const sign = bps > 0n ? '+' : bps < 0n ? '-' : '';
  const v = bps < 0n ? -bps : bps;
  if (v >= 1_000_000n) return sign + groupDigits((v / 100n).toString()) + '%';
  return sign + (v / 100n).toString() + '.' + (v % 100n).toString().padStart(2, '0') + '%';
}
