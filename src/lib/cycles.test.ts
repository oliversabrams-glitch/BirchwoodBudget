import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addCycles, addDays, cycleById, cycleCount, cycleOf, cyclesBetween, isInCycle, lastNCycles, todayIso, DEMO_TODAY,
} from './cycles';

describe('cycleById', () => {
  it('names the cycle by the month it ends in (start day 24)', () => {
    expect(cycleById('2026-12', 24)).toEqual({ id: '2026-12', name: 'Dec 2026', start: '2026-11-24', end: '2026-12-23' });
  });
  it('rolls the start into the previous year for January', () => {
    expect(cycleById('2027-01', 24)).toEqual({ id: '2027-01', name: 'Jan 2027', start: '2026-12-24', end: '2027-01-23' });
  });
  it('start day 1 is the calendar month, including leap February', () => {
    expect(cycleById('2028-02', 1)).toMatchObject({ start: '2028-02-01', end: '2028-02-29' });
    expect(cycleById('2027-02', 1)).toMatchObject({ start: '2027-02-01', end: '2027-02-28' });
    expect(cycleById('2026-12', 1)).toMatchObject({ start: '2026-12-01', end: '2026-12-31' });
  });
  it('start day 28 ends on the 27th', () => {
    expect(cycleById('2027-03', 28)).toMatchObject({ start: '2027-02-28', end: '2027-03-27' });
  });
  it('rejects invalid ids and start days', () => {
    expect(() => cycleById('2026-13', 24)).toThrow(RangeError);
    expect(() => cycleById('2026-1', 24)).toThrow(RangeError);
    for (const bad of [0, 29, -1, 24.5, NaN]) expect(() => cycleById('2026-12', bad)).toThrow(RangeError);
  });
});

describe('cycleOf', () => {
  it('23rd is the end of one cycle, 24th starts the next', () => {
    expect(cycleOf('2026-12-23', 24).id).toBe('2026-12');
    expect(cycleOf('2026-12-24', 24).id).toBe('2027-01');
    expect(cycleOf('2026-11-24', 24).id).toBe('2026-12');
  });
  it('year rollover Dec -> Jan', () => {
    expect(cycleOf('2026-12-31', 24)).toMatchObject({ id: '2027-01', start: '2026-12-24', end: '2027-01-23' });
    expect(cycleOf('2027-01-01', 24).id).toBe('2027-01');
    expect(cycleOf('2027-01-23', 24).id).toBe('2027-01');
  });
  it('24 Feb boundary in leap (2028) and non-leap (2027) years, and Feb 29', () => {
    expect(cycleOf('2028-02-23', 24).id).toBe('2028-02');
    expect(cycleOf('2028-02-24', 24).id).toBe('2028-03');
    expect(cycleOf('2028-02-29', 24)).toMatchObject({ id: '2028-03', start: '2028-02-24', end: '2028-03-23' });
    expect(cycleOf('2027-02-24', 24).id).toBe('2027-03');
    expect(cycleOf('2027-02-28', 24).id).toBe('2027-03');
    expect(cycleOf('2027-03-01', 24).id).toBe('2027-03');
  });
  it('start day 1 and 28', () => {
    expect(cycleOf('2026-12-01', 1).id).toBe('2026-12');
    expect(cycleOf('2026-12-31', 1).id).toBe('2026-12');
    expect(cycleOf('2026-12-27', 28).id).toBe('2026-12');
    expect(cycleOf('2026-12-28', 28).id).toBe('2027-01');
  });
  it('every date in a long span falls in exactly the cycle that contains it', () => {
    for (const sd of [1, 15, 24, 28]) {
      let d = '2027-12-01';
      for (let i = 0; i < 800; i++) {
        const c = cycleOf(d, sd);
        expect(isInCycle(d, c)).toBe(true);
        expect(isInCycle(d, cycleById(addCycles(c.id, 1), sd))).toBe(false);
        d = addDays(d, 1);
      }
    }
  });
  it('rejects impossible dates', () => {
    expect(() => cycleOf('2027-02-29', 24)).toThrow(RangeError);
    expect(() => cycleOf('2027-13-01', 24)).toThrow(RangeError);
    expect(() => cycleOf('27-01-01', 24)).toThrow(RangeError);
    expect(() => cycleOf('2027-1-1', 24)).toThrow(RangeError);
  });
});

describe('cycle ranges', () => {
  it('addCycles crosses years both ways', () => {
    expect(addCycles('2026-12', 1)).toBe('2027-01');
    expect(addCycles('2027-01', -1)).toBe('2026-12');
    expect(addCycles('2026-12', 0)).toBe('2026-12');
    expect(addCycles('2026-12', 25)).toBe('2029-01');
    expect(() => addCycles('2026-12', 1.5)).toThrow(RangeError);
  });
  it('cyclesBetween is inclusive, ordered, across years', () => {
    expect(cyclesBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(cyclesBetween('2026-12', '2026-12')).toEqual(['2026-12']);
    expect(cyclesBetween('2027-02', '2026-11')).toEqual([]);
  });
  it('cycleCount agrees with cyclesBetween', () => {
    expect(cycleCount('2026-11', '2027-02')).toBe(4);
    expect(cycleCount('2026-12', '2026-12')).toBe(1);
    expect(cycleCount('2027-02', '2026-11')).toBe(0);
    expect(cycleCount('2025-12', '2026-11')).toBe(12);
  });
  it('lastNCycles ends at endId, oldest first', () => {
    expect(lastNCycles('2026-11', 12)[0]).toBe('2025-12');
    expect(lastNCycles('2026-11', 12)).toHaveLength(12);
    expect(lastNCycles('2026-11', 12).at(-1)).toBe('2026-11');
    expect(lastNCycles('2026-11', 0)).toEqual([]);
    expect(() => lastNCycles('2026-11', -1)).toThrow(RangeError);
  });
});

describe('todayIso', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
  it('is the local date, zero padded', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 5, 12, 0, 0));
    expect(todayIso()).toBe('2027-01-05');
  });
  it('is the fixed sample date in demo mode', () => {
    vi.stubEnv('DEMO_MODE', '1');
    expect(todayIso()).toBe(DEMO_TODAY);
    expect(DEMO_TODAY).toBe('2026-12-10');
  });
});
