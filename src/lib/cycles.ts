/**
 * Budget cycles. Dates are ISO `YYYY-MM-DD` strings with no timezone; all maths is on calendar fields.
 *
 * A cycle runs from `startDay` of one month to `startDay - 1` of the next and is NAMED BY THE MONTH IT ENDS IN.
 * With startDay 24, cycle "Dec 2026" (id `2026-12`) = 2026-11-24 .. 2026-12-23.
 * startDay 1 gives calendar months. startDay must be 1..28 so every month contains it.
 */
import type { CycleId, IsoDate } from './types';
export type { CycleId, IsoDate } from './types';

export interface Cycle {
  id: CycleId;
  /** e.g. 'Dec 2026' */
  name: string;
  start: IsoDate;
  end: IsoDate;
}

export const DEFAULT_CYCLE_START_DAY = 24;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function assertStartDay(startDay: number): void {
  if (!Number.isInteger(startDay) || startDay < 1 || startDay > 28) {
    throw new RangeError(`Cycle start day must be an integer 1-28, got ${String(startDay)}`);
  }
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

/** Parse and validate an ISO date. Throws on anything that is not a real calendar date. */
export function parseIso(date: IsoDate): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`Invalid ISO date: ${JSON.stringify(date)}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) throw new RangeError(`Invalid calendar date: ${date}`);
  return { y, m, d };
}

export function toIso(y: number, m: number, d: number): IsoDate {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Add whole days using calendar fields (no Date/timezone involved beyond UTC arithmetic). */
export function addDays(date: IsoDate, n: number): IsoDate {
  const { y, m, d } = parseIso(date);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function parseCycleId(id: CycleId): { y: number; m: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(id);
  if (!match) throw new RangeError(`Invalid cycle id: ${JSON.stringify(id)}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) throw new RangeError(`Invalid cycle id: ${id}`);
  return { y, m };
}

function monthIndex(y: number, m: number): number {
  return y * 12 + (m - 1);
}
function fromMonthIndex(i: number): { y: number; m: number } {
  return { y: Math.floor(i / 12), m: (i % 12) + 1 };
}
const cycleIdOf = (y: number, m: number): CycleId => `${pad(y, 4)}-${pad(m)}`;

/** The cycle with the given id for a start day. */
export function cycleById(id: CycleId, startDay: number): Cycle {
  assertStartDay(startDay);
  const { y, m } = parseCycleId(id);
  const name = `${MONTHS[m - 1]} ${y}`;
  if (startDay === 1) {
    return { id, name, start: toIso(y, m, 1), end: toIso(y, m, daysInMonth(y, m)) };
  }
  const prev = fromMonthIndex(monthIndex(y, m) - 1);
  return { id, name, start: toIso(prev.y, prev.m, startDay), end: toIso(y, m, startDay - 1) };
}

/** The cycle that contains `date`. */
export function cycleOf(date: IsoDate, startDay: number): Cycle {
  assertStartDay(startDay);
  const { y, m, d } = parseIso(date);
  // A date on or after the start day belongs to the cycle ending next month (unless startDay is 1).
  const endIdx = startDay > 1 && d >= startDay ? monthIndex(y, m) + 1 : monthIndex(y, m);
  const e = fromMonthIndex(endIdx);
  return cycleById(cycleIdOf(e.y, e.m), startDay);
}

/** Shift a cycle id by n cycles (negative allowed). Independent of start day. */
export function addCycles(id: CycleId, n: number): CycleId {
  if (!Number.isInteger(n)) throw new RangeError(`addCycles: n must be an integer, got ${String(n)}`);
  const { y, m } = parseCycleId(id);
  const e = fromMonthIndex(monthIndex(y, m) + n);
  return cycleIdOf(e.y, e.m);
}

/** Number of cycles from `fromId` to `toId` inclusive. 0 if `toId` is before `fromId`. */
export function cycleCount(fromId: CycleId, toId: CycleId): number {
  const a = parseCycleId(fromId);
  const b = parseCycleId(toId);
  return Math.max(0, monthIndex(b.y, b.m) - monthIndex(a.y, a.m) + 1);
}

/** Cycle ids from `fromId` to `toId`, inclusive, oldest first. Empty if `toId` is before `fromId`. */
export function cyclesBetween(fromId: CycleId, toId: CycleId): CycleId[] {
  const n = cycleCount(fromId, toId);
  return Array.from({ length: n }, (_, i) => addCycles(fromId, i));
}

/** The last `n` cycles ending at `endId` (inclusive), oldest first. */
export function lastNCycles(endId: CycleId, n: number): CycleId[] {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`lastNCycles: n must be a non-negative integer, got ${String(n)}`);
  return Array.from({ length: n }, (_, i) => addCycles(endId, i - n + 1));
}

export function isInCycle(date: IsoDate, cycle: Cycle): boolean {
  parseIso(date);
  return date >= cycle.start && date <= cycle.end; // ISO strings sort chronologically
}

/** Fixed "today" used in demo mode (deterministic sample data). */
export const DEMO_TODAY: IsoDate = '2026-12-10';

/**
 * Today's date as ISO (server local date). In DEMO_MODE this is the fixed demo date so the
 * sample data and the UI always agree.
 */
export function todayIso(): IsoDate {
  if (process.env.DEMO_MODE === '1') return DEMO_TODAY;
  const t = new Date();
  return toIso(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
