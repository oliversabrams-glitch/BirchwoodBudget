/**
 * Money helpers. Binding rule 1: money is integer pence. No floats, no rounding of stored values.
 *
 * Everything here is string / integer based. The only place a float appears is `percentOf`, whose
 * result is for display only and must never be stored.
 */

/** Integer pence. Always a safe integer. Negative = money out in ledger contexts. */
export type Pence = number;

export class MoneyParseError extends Error {
  constructor(input: string, reason: string) {
    super(`Cannot parse money value ${JSON.stringify(input)}: ${reason}`);
    this.name = 'MoneyParseError';
  }
}

/** Throws unless `n` is a safe integer. Returns it for chaining. */
export function assertPence(n: unknown): asserts n is Pence {
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
    throw new TypeError(`Expected integer pence (safe integer), got ${String(n)}`);
  }
}

const MINUS = '−';

/**
 * Parse a money string to integer pence without any float maths.
 *
 * Accepts: `1,234.56`, `1234.56`, `-12.30`, `−12.30`, `£7.40`, `-£7.40`, `£-7.40`, `+5.00`, `12` (whole pounds).
 * Requires exactly 0 or 2 decimal places (`0.5` and `1.234` throw). Thousands separators, if present,
 * must be well formed (`1,234`, not `12,34`).
 * Rejects `CR` / `DR` suffixes and anything else: suffix handling belongs to the statement parsers.
 */
export function parsePence(s: string): Pence {
  if (typeof s !== 'string') throw new MoneyParseError(String(s), 'not a string');
  let t = s.trim();
  if (t === '') throw new MoneyParseError(s, 'empty');
  let negative = false;
  const takeSign = () => {
    if (t[0] === '-' || t[0] === MINUS) {
      negative = !negative;
      t = t.slice(1);
      return true;
    }
    if (t[0] === '+') {
      t = t.slice(1);
      return true;
    }
    return false;
  };
  takeSign();
  if (t[0] === '£') {
    t = t.slice(1);
    // allow a sign after the currency symbol, but only if none came before it
    if (!s.trim().startsWith('-') && !s.trim().startsWith(MINUS) && !s.trim().startsWith('+')) takeSign();
  }
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?$/.exec(t);
  if (!m) throw new MoneyParseError(s, 'expected digits with optional thousands commas and exactly 2 decimals');
  const whole = m[1].replace(/,/g, '');
  const frac = m[2] ?? '00';
  const n = Number(whole + frac); // pure digit string: exact for safe-integer range
  if (!Number.isSafeInteger(n)) throw new MoneyParseError(s, 'value too large');
  return negative && n !== 0 ? -n : n;
}

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface FormatGBPOptions {
  /** Show pence (default true). When false, rounds for display only to whole pounds, half away from zero. */
  pence?: boolean;
  /**
   * 'auto' (default): minus for negatives only. 'always': also `+` for positives (zero has no sign).
   * 'never': absolute value.
   */
  sign?: 'auto' | 'always' | 'never';
}

/**
 * Format pence as GBP with en-GB grouping: `£1,234.56`, `−£12.30`.
 * The negative sign is the true minus U+2212 (not a hyphen) so it is visually distinct and never
 * mistaken for a range dash. Integer maths only.
 */
export function formatGBP(p: Pence, opts: FormatGBPOptions = {}): string {
  assertPence(p);
  const { pence = true, sign = 'auto' } = opts;
  const abs = Math.abs(p);
  let body: string;
  let isZero: boolean;
  if (pence) {
    const pounds = Math.floor(abs / 100);
    const rem = abs % 100;
    body = `£${group(String(pounds))}.${String(rem).padStart(2, '0')}`;
    isZero = abs === 0;
  } else {
    const pounds = Math.floor((abs + 50) / 100); // half away from zero (abs is non-negative)
    body = `£${group(String(pounds))}`;
    isZero = pounds === 0;
  }
  if (isZero || sign === 'never') return body;
  if (p < 0) return `${MINUS}${body}`;
  return sign === 'always' ? `+${body}` : body;
}

/** Exact integer sum. Throws if any element is not integer pence or the total leaves the safe range. */
export function sumPence(xs: readonly Pence[]): Pence {
  let total = 0;
  for (const x of xs) {
    assertPence(x);
    total += x;
    assertPence(total);
  }
  return total;
}

/** `part / whole * 100`, for DISPLAY ONLY (never store). `whole` of 0 returns 0. */
export function percentOf(part: Pence, whole: Pence): number {
  assertPence(part);
  assertPence(whole);
  if (whole === 0) return 0;
  return (part / whole) * 100;
}

/** Pence as a plain `1234.56` string for form inputs (integer maths, no currency symbol or grouping). */
export function formatPenceInput(p: Pence): string {
  assertPence(p);
  const abs = Math.abs(p);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return p < 0 && abs !== 0 ? `-${s}` : s;
}
