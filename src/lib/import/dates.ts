/** Date helpers for statement parsing. No Date objects: calendar fields only, validated. */
import { daysInMonth, toIso } from '@/lib/cycles';
import type { IsoDate } from '@/lib/types';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function monthNumber(name: string): number | null {
  return MONTHS[name.toLowerCase()] ?? null;
}

function build(y: number, m: number, d: number): IsoDate | null {
  if (m < 1 || m > 12 || d < 1 || y < 1900 || y > 2200 || d > daysInMonth(y, m)) return null;
  return toIso(y, m, d);
}

/** `dd.mm.yyyy` (older Investec layout) or `d MMM yyyy` / `d MMMM yyyy` (layout from mid-2026). Anything else: null. */
export function parseStatementDate(text: string): IsoDate | null {
  const t = text.trim();
  let m = /^(\d{1,2})\.(\d{2})\.(\d{4})$/.exec(t);
  if (m) return build(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})$/.exec(t);
  if (m) {
    const mon = monthNumber(m[2]);
    return mon === null ? null : build(Number(m[3]), mon, Number(m[1]));
  }
  return null;
}
