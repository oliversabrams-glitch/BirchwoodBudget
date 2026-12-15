/**
 * Strict value parsing for old-board data. Anything not exactly representable returns null (the caller reports
 * it and skips the row). Binding rules 1 and 2: no floats, no guessing.
 */
import { parsePence, type Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

/** Money text from a sheet cell (or a JSON number's decimal text) to pence. Blank -> 'blank'; bad -> null. */
export function moneyCell(raw: string | number | null | undefined): Pence | 'blank' | null {
  if (raw === null || raw === undefined) return 'blank';
  let s = typeof raw === 'number' ? numberToPlainString(raw) : raw.trim();
  if (s === null) return null;
  if (s === '') return 'blank';
  // One decimal place ("450.5") is exact; pad it. Three or more are rejected by parsePence (no rounding).
  if (/^[-+−]?£?[-+−]?[\d,]+\.\d$/.test(s)) s += '0';
  try {
    return parsePence(s);
  } catch {
    return null;
  }
}

/** A JSON number as plain decimal text, or null when it is not finite or would need exponent notation. */
function numberToPlainString(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  const s = String(n);
  return /e/i.test(s) ? null : s;
}

/** dd.mm.yyyy, dd/mm/yyyy or yyyy-mm-dd, validated as a real calendar date. Anything else -> null. */
export function parseOldDate(raw: string): IsoDate | null {
  const t = raw.trim();
  let y: string;
  let m: string;
  let d: string;
  let hit = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(t);
  if (hit) [, d, m, y] = hit;
  else {
    hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
    if (!hit) return null;
    [, y, m, d] = hit;
  }
  const yy = Number(y);
  const mm = Number(m);
  const dd = Number(d);
  const probe = new Date(Date.UTC(yy, mm - 1, dd));
  if (probe.getUTCFullYear() !== yy || probe.getUTCMonth() !== mm - 1 || probe.getUTCDate() !== dd) return null;
  return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export const normaliseName = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
