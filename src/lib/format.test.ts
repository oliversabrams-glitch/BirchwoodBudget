import { describe, expect, it } from 'vitest';
import { formatDate } from './format';

describe('formatDate', () => {
  it('formats ISO dates without timezone shifts', () => {
    expect(formatDate('2026-11-23')).toBe('23 Nov 2026');
    expect(formatDate('2027-01-01')).toBe('1 Jan 2027');
    expect(formatDate('2028-02-29', { year: false })).toBe('29 Feb');
  });
  it('rejects invalid dates', () => {
    expect(() => formatDate('2027-02-30')).toThrow(RangeError);
  });
});
