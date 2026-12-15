import { describe, expect, it } from 'vitest';
import {
  buildBucketBars, buildHero, buildTrend, buildWarning, cycleRange, intoPots, loansLeft, topPointers, trendAverage,
} from './model';

const summary = (spent: number, budget: number) => ({
  cycleId: '2026-11',
  budgetPence: budget,
  spentPence: spent,
  byBucket: {
    fixed: { budgetPence: 355000, spentPence: 353600 },
    non_monthly: { budgetPence: 55000, spentPence: 55000 },
    flexible: { budgetPence: 210000, spentPence: 186000 },
  },
});

describe('buildHero', () => {
  it('under budget: positive underPence and percent of budget', () => {
    const h = buildHero(summary(594600, 620000));
    expect(h.state).toBe('under');
    expect(h.underPence).toBe(25400);
    expect(Math.round(h.percent!)).toBe(96);
  });
  it('over budget: negative underPence', () => {
    const h = buildHero(summary(630000, 620000));
    expect(h.state).toBe('over');
    expect(h.underPence).toBe(-10000);
    expect(h.percent).toBeGreaterThan(100);
  });
  it('exactly on budget', () => {
    expect(buildHero(summary(620000, 620000)).state).toBe('on');
  });
  it('no summary is unknown, never zero', () => {
    const h = buildHero(null);
    expect(h).toEqual({ percent: null, underPence: null, state: 'unknown', spentPence: null, budgetPence: null });
  });
  it('zero budget has no percentage', () => {
    expect(buildHero(summary(100, 0)).percent).toBeNull();
  });
});

describe('buildBucketBars', () => {
  it('orders fixed, non-monthly, flexible', () => {
    expect(buildBucketBars(summary(1, 2)).map((b) => b.bucket)).toEqual(['fixed', 'non_monthly', 'flexible']);
  });
  it('empty when unknown', () => {
    expect(buildBucketBars(null)).toEqual([]);
  });
});

describe('buildTrend', () => {
  it('sums only budgeted buckets per cycle and keeps order of requested cycles', () => {
    const cols = buildTrend(['2026-10', '2026-11', '2026-12'], [
      { cycleId: '2026-11', bucket: 'fixed', spentPence: 100 },
      { cycleId: '2026-11', bucket: 'flexible', spentPence: 50 },
      { cycleId: '2026-11', bucket: 'income', spentPence: 99999 },
      { cycleId: '2026-11', bucket: 'transfer', spentPence: 7 },
      { cycleId: '2026-10', bucket: 'non_monthly', spentPence: 20 },
    ]);
    expect(cols.map((c) => c.cycleId)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(cols[1].totalPence).toBe(150);
    expect(cols[0].totalPence).toBe(20);
    expect(cols.map((c) => c.label)).toEqual(['Oct', 'Nov', 'Dec']);
  });
  it('marks cycles without rows as no data rather than zero spend', () => {
    const cols = buildTrend(['2026-10'], []);
    expect(cols[0].noData).toBe(true);
    expect(trendAverage(cols)).toBeNull();
  });
  it('average ignores no-data cycles', () => {
    const cols = buildTrend(['2026-09', '2026-10', '2026-11'], [
      { cycleId: '2026-10', bucket: 'fixed', spentPence: 100 },
      { cycleId: '2026-11', bucket: 'fixed', spentPence: 201 },
    ]);
    expect(trendAverage(cols)).toEqual({ averagePence: 150, cycles: 2 });
  });
});

describe('buildWarning', () => {
  const base = {
    potId: 'p1', oneOffId: 'p1', savedPence: 0, name: 'Car service and MOT', amountPence: 45000, dueOn: '2027-01-14', cycleId: '2027-01',
    covered: false, shortfallPence: 45000, flexibleBeforePence: 210000, flexibleAfterPence: 165000, planned: false,
  };
  it('none when there are no warnings', () => {
    expect(buildWarning([])).toBeNull();
  });
  it('takes the first warning and allows planning when uncovered with a pot', () => {
    const w = buildWarning([base, { ...base, name: 'Other' }])!;
    expect(w.name).toBe('Car service and MOT');
    expect(w.canPlan).toBe(true);
  });
  it('covered warnings show zero shortfall and cannot be planned', () => {
    const w = buildWarning([{ ...base, covered: true, shortfallPence: 0 }])!;
    expect(w.shortfallPence).toBe(0);
    expect(w.canPlan).toBe(false);
  });
  it('a pot-less one-off can be planned (by oneOffId); once planned it cannot', () => {
    const potless = buildWarning([{ ...base, potId: null, oneOffId: 'item-1' }])!;
    expect(potless.canPlan).toBe(true);
    expect(potless.oneOffId).toBe('item-1');
    expect(buildWarning([{ ...base, planned: true }])!.canPlan).toBe(false);
  });
  it('keeps unknown figures as null', () => {
    const w = buildWarning([{ ...base, flexibleBeforePence: null, flexibleAfterPence: null }])!;
    expect(w.flexibleAfterPence).toBeNull();
  });
});

describe('misc mappers', () => {
  it('topPointers sorts largest first and caps at 3', () => {
    const mk = (id: string, n: number) => ({ id, title: id, annualSavingPence: n, evidenceHref: '/x' });
    expect(topPointers([mk('a', 1), mk('b', 9), mk('c', 5), mk('d', 7)]).map((p) => p.id)).toEqual(['b', 'd', 'c']);
  });
  it('empty pots / loans are unknown, not £0', () => {
    expect(intoPots({ intoPotsPerCyclePence: 0, pots: [] })).toBe(0);
    expect(loansLeft({ totalBalancePence: 0, loans: [] })).toBe(0);
    expect(intoPots(null)).toBeNull();
    expect(loansLeft(null)).toBeNull();
    expect(intoPots({ intoPotsPerCyclePence: 55000, pots: [{}] })).toBe(55000);
    expect(loansLeft({ totalBalancePence: 735000, loans: [{}] })).toBe(735000);
  });
  it('cycleRange formats', () => {
    expect(cycleRange({ start: '2026-10-24', end: '2026-11-23' })).toBe('24 Oct to 23 Nov');
  });
});
