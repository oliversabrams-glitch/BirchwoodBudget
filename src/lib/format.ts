import type { IsoDate } from './types';
import { parseIso } from './cycles';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-11-23' -> '23 Nov 2026'. No timezone involved. */
export function formatDate(date: IsoDate, opts: { year?: boolean } = {}): string {
  const { y, m, d } = parseIso(date);
  return `${d} ${MONTHS[m - 1]}${opts.year === false ? '' : ` ${y}`}`;
}
