import { describe, expect, it } from 'vitest';
import { rolloverFromPrevious } from './rollover';

describe('rolloverFromPrevious (single-cycle)', () => {
  it('rolls the previous cycle underspend (mock-up: 2,100 budget, 1,860 spent -> 240)', () => {
    expect(rolloverFromPrevious(210000, 186000, true)).toBe(24000);
  });
  it('floors at zero on overspend', () => {
    expect(rolloverFromPrevious(100000, 130000, true)).toBe(0);
    expect(rolloverFromPrevious(100000, 100000, true)).toBe(0);
  });
  it('is 0 when disabled', () => {
    expect(rolloverFromPrevious(100000, 10000, false)).toBe(0);
  });
  it('a net refund month (negative actual) adds to the underspend', () => {
    expect(rolloverFromPrevious(10000, -5000, true)).toBe(15000);
  });
  it('stays integer pence', () => {
    expect(Number.isInteger(rolloverFromPrevious(33333, 7, true))).toBe(true);
  });
});
