import { describe, expect, it } from 'vitest';
import { annualCostPence, detectCadence, monthlyCostPence, priceRises, type Charge } from './cadence';

const mk = (dates: string[], amounts: number | number[] = 1000): Charge[] =>
  dates.map((d, i) => ({ id: `c${i}`, postedOn: d, amountPence: Array.isArray(amounts) ? amounts[i] : amounts }));

describe('detectCadence', () => {
  it('detects monthly from 3+ charges with 26-35 day gaps', () => {
    const d = detectCadence(mk(['2026-08-06', '2026-09-06', '2026-10-06', '2026-11-06']));
    expect(d?.cadence).toBe('monthly');
    expect(d?.lastSeenOn).toBe('2026-11-06');
  });
  it('needs 3 monthly charges: two are not enough', () => {
    expect(detectCadence(mk(['2026-10-06', '2026-11-06']))).toBeNull();
  });
  it('detects annual from 2 charges 350-380 days apart', () => {
    expect(detectCadence(mk(['2025-03-02', '2026-03-02']))?.cadence).toBe('annual');
    expect(detectCadence(mk(['2025-03-02', '2026-04-20']))).toBeNull(); // 414 days
  });
  it('detects weekly and quarterly', () => {
    expect(detectCadence(mk(['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22']))?.cadence).toBe('weekly');
    expect(detectCadence(mk(['2026-02-01', '2026-05-02', '2026-08-01']))?.cadence).toBe('quarterly');
  });
  it('rejects irregular gaps', () => {
    expect(detectCadence(mk(['2026-06-01', '2026-06-21', '2026-08-12', '2026-09-12']))).toBeNull();
    // one skipped month breaks monthly
    expect(detectCadence(mk(['2026-06-06', '2026-07-06', '2026-09-06', '2026-10-06']))).toBeNull();
  });
  it('rejects wildly varying amounts (bills, not a fixed price)', () => {
    expect(detectCadence(mk(['2026-08-06', '2026-09-06', '2026-10-06'], [1000, 4500, 1200]))).toBeNull();
  });
  it('treats a charge within 10 days of another as an extra, not a new cycle', () => {
    const d = detectCadence(mk(['2026-08-06', '2026-09-06', '2026-10-06', '2026-10-09', '2026-11-06']));
    expect(d?.cadence).toBe('monthly');
    expect(d?.extras.map((x) => x.charge.postedOn)).toEqual(['2026-10-09']);
  });
});

describe('costs', () => {
  it('annual cost is exact integer pence per cadence', () => {
    expect(annualCostPence('monthly', 1899)).toBe(22788);
    expect(annualCostPence('weekly', 250)).toBe(13000);
    expect(annualCostPence('quarterly', 3000)).toBe(12000);
    expect(annualCostPence('annual', 9999)).toBe(9999);
  });
  it('monthly equivalent is exact for monthly and flagged inexact otherwise', () => {
    expect(monthlyCostPence('monthly', 899)).toEqual({ pence: 899, exact: true });
    expect(monthlyCostPence('annual', 9999)).toEqual({ pence: 833, exact: false });
    expect(monthlyCostPence('annual', 12000)).toEqual({ pence: 1000, exact: true });
  });
});

describe('priceRises', () => {
  const leads = mk(['2026-08-06', '2026-09-06', '2026-10-06', '2026-11-06'], [1799, 1799, 1899, 1899]);
  it('finds rises at or above the threshold only', () => {
    expect(priceRises(leads, 100).map((r) => r.risePence)).toEqual([100]);
    expect(priceRises(leads, 101)).toEqual([]);
  });
  it('a threshold of 0 still needs a real rise', () => {
    expect(priceRises(mk(['2026-08-06', '2026-09-06'], [500, 500]), 0)).toEqual([]);
  });
  it('ignores drops', () => {
    expect(priceRises(mk(['2026-08-06', '2026-09-06'], [900, 500]), 1)).toEqual([]);
  });
});
