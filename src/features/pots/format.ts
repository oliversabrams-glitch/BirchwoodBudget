import { parseIso } from '@/lib/cycles';
import type { IsoDate } from '@/lib/types';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 14 January 2027 */
export function longDate(d: IsoDate): string {
  const { y, m, d: day } = parseIso(d);
  return `${day} ${MONTHS[m - 1]} ${y}`;
}
/** November 2027 */
export function monthYear(d: IsoDate): string {
  const { y, m } = parseIso(d);
  return `${MONTHS[m - 1]} ${y}`;
}
