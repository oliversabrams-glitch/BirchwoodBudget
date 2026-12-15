import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import type { ComingUpItem, OneOffWarning, PotView } from '@/features/pots/api';

const pots = vi.hoisted(() => ({
  warnings: [] as unknown[] | 'not-implemented',
  comingUp: [] as unknown[] | 'not-implemented',
  pots: [] as unknown[] | 'not-implemented',
}));
vi.mock('@/features/pots/api', () => ({
  getOneOffWarnings: async () => {
    if (pots.warnings === 'not-implemented') throw new (await import('@/lib/types')).NotImplemented('getOneOffWarnings');
    return pots.warnings;
  },
  getPotsSummary: async () => {
    if (pots.pots === 'not-implemented') throw new (await import('@/lib/types')).NotImplemented('getPotsSummary');
    return { intoPotsPerCyclePence: 0, pots: pots.pots };
  },
  getComingUp: async () => {
    if (pots.comingUp === 'not-implemented') throw new (await import('@/lib/types')).NotImplemented('getComingUp');
    return pots.comingUp;
  },
}));

import { getCycleBudgetSummary, getSafeToSpend } from './api';
import { clearCycleOverride, resolveBudgets, setBudget, BudgetEditError } from './budgets';
import { getCycleView, getSafeToSpendDetail, getYearPlan } from './service';

const ASOF = '2026-12-10'; // current cycle 2026-12 (24 Nov - 23 Dec), last closed 2026-11

let root: TestDb;
let db: Db;
let ids: { groc: string; eat: string; rent: string; pay: string; acct: string; st: string };

const spend = (cat: string | null, amountPence: number, postedOn: string, o: { isTransfer?: boolean } = {}) =>
  makeTransaction(db, { statementId: ids.st, accountId: ids.acct, amountPence, postedOn, categoryId: cat, ...o });

const warning = (o: Partial<OneOffWarning>): OneOffWarning => ({
  potId: null, oneOffId: 'o1', name: 'Car service', amountPence: 45000, dueOn: '2027-01-15', cycleId: '2027-01', covered: false,
  savedPence: 0, shortfallPence: 45000, flexibleBeforePence: null, flexibleAfterPence: null, planned: false, ...o,
});
const pot = (o: Partial<PotView>): PotView => ({
  id: 'p1', name: 'Boiler service', targetPence: 26000, dueOn: '2027-03-12', savedPence: 0, remainingPence: 26000, cyclesLeft: 3, perCyclePence: 0,
  percentSaved: 0, coveredNote: null, dueCycleId: '2027-03', dueNow: false, projectedPence: 26000, covered: true, ...o,
});

beforeAll(async () => { root = await createTestDb(); });
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  pots.warnings = [];
  pots.comingUp = [];
  pots.pots = [];
  const acct = await makeAccount(db);
  const st = await makeStatement(db, acct);
  ids = {
    acct, st,
    groc: await makeCategory(db, { name: 'Groceries', bucket: 'flexible' }),
    eat: await makeCategory(db, { name: 'Eating out', bucket: 'flexible' }),
    rent: await makeCategory(db, { name: 'Rent', bucket: 'fixed' }),
    pay: await makeCategory(db, { name: 'Pay', bucket: 'income' }),
  };
});

describe('resolveBudgets', () => {
  it('a cycle row overrides the year plan for that cycle only', () => {
    const rows = [
      { categoryId: 'a', cycleId: null, amountPence: 100, kind: 'year_plan' as const },
      { categoryId: 'a', cycleId: '2026-11', amountPence: 250, kind: 'cycle' as const },
      { categoryId: 'b', cycleId: '2026-12', amountPence: 7, kind: 'cycle' as const },
    ];
    expect(resolveBudgets(rows, '2026-11').get('a')).toEqual({ pence: 250, source: 'cycle' });
    expect(resolveBudgets(rows, '2026-12').get('a')).toEqual({ pence: 100, source: 'plan' });
    expect(resolveBudgets(rows, '2026-11').has('b')).toBe(false); // other cycle's override is not applied
    expect(resolveBudgets(rows, '2026-12').get('b')).toEqual({ pence: 7, source: 'cycle' });
  });
});

describe('setBudget / clearCycleOverride', () => {
  it('upserts the plan and a cycle override, rejects bad input, and resetting returns to the plan', async () => {
    await setBudget(db, ids.groc, null, 90000);
    await setBudget(db, ids.groc, null, 95000); // update, not a duplicate
    await setBudget(db, ids.groc, '2026-11', 120000);
    await setBudget(db, ids.groc, '2026-11', 125000);
    const v = await getCycleView(db, '2026-11', ASOF);
    const line = v.tables.find((t) => t.bucket === 'flexible')!.lines.find((l) => l.categoryId === ids.groc)!;
    expect(line).toMatchObject({ budgetPence: 125000, budgetSource: 'cycle', planPence: 95000 });
    const dec = (await getCycleView(db, '2026-12', ASOF)).tables.find((t) => t.bucket === 'flexible')!.lines.find((l) => l.categoryId === ids.groc)!;
    expect(dec).toMatchObject({ budgetPence: 95000, budgetSource: 'plan' });
    expect(await clearCycleOverride(db, ids.groc, '2026-11')).toBe(true);
    expect(await clearCycleOverride(db, ids.groc, '2026-11')).toBe(false);
    const back = (await getCycleView(db, '2026-11', ASOF)).tables.find((t) => t.bucket === 'flexible')!.lines.find((l) => l.categoryId === ids.groc)!;
    expect(back.budgetPence).toBe(95000);

    await expect(setBudget(db, ids.groc, null, -1)).rejects.toThrow(BudgetEditError);
    await expect(setBudget(db, ids.groc, null, 10.5)).rejects.toThrow();
    await expect(setBudget(db, ids.groc, '2026-13', 1)).rejects.toThrow(BudgetEditError);
    await expect(setBudget(db, ids.pay, null, 1)).rejects.toThrow(/Income and transfers/);
    const sub = await makeCategory(db, { name: 'Supermarkets', parentId: ids.groc });
    await expect(setBudget(db, sub, null, 1)).rejects.toThrow(/top-level/);
  });

  it("another user cannot see or edit this user's budgets (RLS)", async () => {
    await setBudget(db, ids.groc, null, 90000);
    const other = asUser(root, await createUser(root));
    expect((await getCycleView(other, '2026-11', ASOF)).hasAnyBudget).toBe(false);
    await expect(setBudget(other, ids.groc, null, 1)).rejects.toThrow(/Category not found/);
    expect(await clearCycleOverride(other, ids.groc, '2026-11')).toBe(false);
    expect(await getCycleBudgetSummary(other, '2026-11')).toBeNull();
  });
});

describe('cycle view and summary', () => {
  it('actuals exclude transfers and income, net refunds; override beats plan; totals and left are exact', async () => {
    await setBudget(db, ids.groc, null, 90000);
    await setBudget(db, ids.eat, null, 30000);
    await setBudget(db, ids.rent, null, 240000);
    await setBudget(db, ids.eat, '2026-11', 35000); // override
    await spend(ids.groc, -74250, '2026-11-02');
    await spend(ids.groc, 1250, '2026-11-03'); // refund
    await spend(ids.eat, -26800, '2026-11-05');
    await spend(ids.rent, -240000, '2026-10-30');
    await spend(ids.pay, 500000, '2026-11-01'); // income
    await spend(ids.groc, -100000, '2026-11-04', { isTransfer: true }); // transfer
    await spend(null, -4321, '2026-11-06'); // uncategorised

    const v = await getCycleView(db, '2026-11', ASOF);
    const flex = v.tables.find((t) => t.bucket === 'flexible')!;
    expect(flex.lines.find((l) => l.name === 'Groceries')).toMatchObject({ budgetPence: 90000, actualPence: 73000, leftPence: 17000 });
    expect(flex.lines.find((l) => l.name === 'Eating out')).toMatchObject({ budgetPence: 35000, actualPence: 26800, leftPence: 8200, budgetSource: 'cycle' });
    expect(flex).toMatchObject({ totalBudgetPence: 125000, totalActualPence: 99800, totalLeftPence: 25200 });
    expect(v.tables.find((t) => t.bucket === 'fixed')).toMatchObject({ totalBudgetPence: 240000, totalActualPence: 240000, totalLeftPence: 0 });
    expect(v.totalBudgetPence).toBe(365000);
    expect(v.totalActualPence).toBe(339800);
    expect(v.uncategorised).toEqual({ pence: 4321, count: 1 }); // in no bucket
    expect(v.tables.flatMap((t) => t.lines).some((l) => l.name === 'Pay')).toBe(false);
    expect(v.isOpen).toBe(false);

    const sum = await getCycleBudgetSummary(db, '2026-11');
    expect(sum).toEqual({
      cycleId: '2026-11', budgetPence: 365000, spentPence: 339800,
      byBucket: { fixed: { budgetPence: 240000, spentPence: 240000 }, non_monthly: { budgetPence: 0, spentPence: 0 }, flexible: { budgetPence: 125000, spentPence: 99800 } },
    });
  });

  it('a category with spend but no budget is shown as no budget (null), not zero; summary is null with no budgets at all', async () => {
    await spend(ids.groc, -5000, '2026-11-02');
    expect(await getCycleBudgetSummary(db, '2026-11')).toBeNull();
    const line = (await getCycleView(db, '2026-11', ASOF)).tables.find((t) => t.bucket === 'flexible')!.lines.find((l) => l.name === 'Groceries')!;
    expect(line).toMatchObject({ budgetPence: null, leftPence: null, actualPence: 5000 });
  });

  it('reports the rollover into the cycle and what rolls into the next', async () => {
    await setBudget(db, ids.groc, null, 100000);
    await spend(ids.groc, -70000, '2026-10-02'); // cycle 2026-10: 30000 underspent -> into 2026-11
    await spend(ids.groc, -90000, '2026-11-02'); // cycle 2026-11: base 100000 - 90000 = 10000 -> into 2026-12 (the 30000 is NOT carried again)
    const v = await getCycleView(db, '2026-11', ASOF);
    expect(v.rollover).toEqual({ pence: 30000, provisional: false, unknownReason: null });
    expect(v.rollsIntoNext).toEqual({ pence: 10000, provisional: false });
  });
});

describe('safe-to-spend', () => {
  beforeEach(async () => {
    await setBudget(db, ids.groc, null, 100000);
    await setBudget(db, ids.eat, null, 50000); // flexible budget 150000
    await spend(ids.groc, -120000, '2026-09-30'); // 2026-10: budget 150000 spent 120000 -> into 2026-11 = 30000 (first data cycle)
    await spend(ids.groc, -200000, '2026-11-02'); // 2026-11: 150000+30000-200000 -> floor 0 into 2026-12
    await spend(ids.groc, -10000, '2026-11-26'); // 2026-12 so far (open)
  });

  it('chain with overspend floor: rollover into 2026-12 is 0; into 2027-01 is provisional', async () => {
    const d = await getSafeToSpendDetail(db, '2026-12', ASOF);
    expect(d.known && d.value).toMatchObject({ flexibleBudgetPence: 150000, rolloverPence: 0, uncoveredOneOffsPence: 0, safeToSpendPence: 150000 });
    const jan = await getSafeToSpendDetail(db, '2027-01', ASOF);
    // Dec so far: 150000 + 0 - 10000 = 140000 provisional rollover
    expect(jan.known && jan.value.rolloverPence).toBe(140000);
    expect(jan.known && jan.rolloverProvisional).toBe(true);
  });

  it('disabling rollover zeroes it', async () => {
    await setSetting(db, 'flexible_rollover_enabled', false);
    const jan = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(jan.known && jan.value.rolloverPence).toBe(0);
    expect(jan.known && jan.value.safeToSpendPence).toBe(150000);
  });

  it('rolls underspend in (2026-11 into 2026-12 when Nov underspent)', async () => {
    await setSetting(db, 'flexible_rollover_enabled', true);
    const d = await getSafeToSpendDetail(db, '2026-11', ASOF);
    // into 2026-11 = 150000 - 120000 = 30000
    expect(d.known && d.value).toMatchObject({ rolloverPence: 30000, safeToSpendPence: 180000 });
  });

  it('subtracts uncovered one-offs, ignores covered ones and other cycles', async () => {
    pots.warnings = [
      warning({ name: 'Car service', shortfallPence: 45000 }),
      warning({ name: 'Boiler', covered: true, shortfallPence: 0 }),
      warning({ name: 'Holiday', cycleId: '2027-02', shortfallPence: 99999 }),
      warning({ name: 'Vet', shortfallPence: 5000 }),
    ];
    const d = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(d.known && d.value).toMatchObject({ flexibleBudgetPence: 150000, rolloverPence: 140000, uncoveredOneOffsPence: 50000, safeToSpendPence: 240000 });
    expect(d.known && d.uncoveredOneOffs.map((u) => u.name)).toEqual(['Car service', 'Vet']);
    expect((await getSafeToSpend(db, '2027-01'))?.safeToSpendPence).toBeDefined();
  });

  it('is unknown, with the reason, when a shortfall is unknown', async () => {
    pots.warnings = [warning({ name: 'Car service', shortfallPence: null })];
    const d = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(d.known).toBe(false);
    expect(!d.known && d.reason).toContain('Car service');
    expect(await getSafeToSpend(db, '2027-01')).toBeNull();
  });

  it('a planned-around one-off reduces the flexible budget (named) and is not subtracted twice', async () => {
    pots.warnings = [warning({ name: 'Car service', shortfallPence: 45000, planned: true })];
    const d = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(d.known && d.value).toMatchObject({ flexibleBudgetPence: 105000, uncoveredOneOffsPence: 0, safeToSpendPence: 105000 + 140000 });
    expect(d.known && d.baseFlexibleBudgetPence).toBe(150000);
    expect(d.known && d.plannedAround).toEqual([{ name: 'Car service', shortfallPence: 45000 }]);
  });

  it('a planned one-off with an unknown shortfall is still unknown', async () => {
    pots.warnings = [warning({ shortfallPence: null, planned: true })];
    expect((await getSafeToSpendDetail(db, '2027-01', ASOF)).known).toBe(false);
  });

  it('is unknown when the one-off warnings are not implemented, no flexible budget exists, the cycle is beyond the warning window, or the rollover cannot be derived', async () => {
    pots.warnings = 'not-implemented';
    const a = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(!a.known && a.reason).toMatch(/not available/);
    pots.warnings = [];
    const beyond = await getSafeToSpendDetail(db, '2027-02', ASOF);
    expect(!beyond.known && beyond.reason).toMatch(/depends on a cycle that has not started/);
    await setSetting(db, 'oneoff_warning_lead_cycles', 0);
    const lead0 = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(!lead0.known && lead0.reason).toMatch(/0 cycles ahead/);
    const other = asUser(root, await createUser(root));
    const none = await getSafeToSpendDetail(other, '2026-12', ASOF);
    expect(!none.known && none.reason).toMatch(/No flexible budget/);
  });

  it('negative safe-to-spend is reported as a negative integer, not hidden', async () => {
    pots.warnings = [warning({ shortfallPence: 900000 })];
    const d = await getSafeToSpendDetail(db, '2027-01', ASOF);
    expect(d.known && d.value.safeToSpendPence).toBe(150000 + 140000 - 900000);
  });
});

describe('year plan', () => {
  const item = (o: Partial<ComingUpItem>): ComingUpItem => ({ label: 'x', date: '2027-03-12', amountPence: 26000, kind: 'one_off', isTransfer: false, ...o });

  it('totals the next 12 cycles (with an override) against the last 12 actual, in integer pence', async () => {
    await setBudget(db, ids.groc, null, 100000);
    await setBudget(db, ids.rent, null, 50000);
    await setBudget(db, ids.groc, '2027-03', 130000);
    await spend(ids.groc, -1, '2025-11-30'); // first data in cycle 2025-12 => last 12 complete
    for (const c of ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) {
      await spend(ids.groc, -80000, `${c}-15`);
      await spend(ids.rent, -50000, `${c}-10`);
    }
    await spend(ids.pay, 400000, '2026-11-01'); // income never counts
    const y = await getYearPlan(db, ASOF);
    expect(y.planCycles[0]).toBe('2026-12');
    expect(y.planCycles[11]).toBe('2027-11');
    expect(y.plannedTotalPence).toBe(12 * 150000 + 30000);
    expect(y.last12Cycles[0]).toBe('2025-12');
    expect(y.last12Complete).toBe(true);
    // groceries: 12 * 80000 + the 1p in the first cycle (2025-11-30 is in 2025-12)
    const groc = y.rows.find((r) => r.name === 'Groceries')!;
    expect(groc).toMatchObject({ perCyclePence: 100000, yearPence: 1230000, actualPence: 960001, differencePence: 1230000 - 960001 });
    const rent = y.rows.find((r) => r.name === 'Rent')!;
    expect(rent).toMatchObject({ yearPence: 600000, actualPence: 600000, differencePence: 0 });
    expect(y.last12ActualPence).toBe(1560001);
    expect(y.differencePence).toBe(y.plannedTotalPence - 1560001);
    expect(y.rows.some((r) => r.name === 'Pay')).toBe(false);
    expect(y.perCycleTotals.find((p) => p.cycleId === '2027-03')!.planPence).toBe(180000);
  });

  it('the last-12 comparison is unknown, not zero, when there are fewer than 12 cycles of data', async () => {
    await setBudget(db, ids.groc, null, 100000);
    await spend(ids.groc, -80000, '2026-09-30');
    const y = await getYearPlan(db, ASOF);
    expect(y.last12Complete).toBe(false);
    expect(y.last12ActualPence).toBeNull();
    expect(y.differencePence).toBeNull();
    expect(y.rows[0].actualPence).toBeNull();
    expect(y.differenceUnknownReason).toMatch(/Fewer than 12 cycles/);
  });

  it('one-offs: pots use their own covered flag, pot-less one-offs are uncovered, unknown amounts flagged, out-of-window dropped, transfers ignored', async () => {
    await setBudget(db, ids.groc, null, 100000);
    pots.comingUp = [
      item({ label: 'Boiler service', date: '2027-03-12', amountPence: 26000 }),
      item({ label: 'Holiday', date: '2027-07-10', amountPence: 300000 }),
      item({ label: 'Car service', date: '2027-01-15', amountPence: 45000 }), // no pot
      item({ label: 'Mystery', date: '2027-05-01', amountPence: null }), // no pot, unknown amount
      item({ label: 'Far away', date: '2028-06-01', amountPence: 5000 }),
      item({ label: 'Amex payment', date: '2027-01-03', amountPence: 90000, kind: 'transfer', isTransfer: true }),
      item({ label: 'Rent', date: '2027-01-01', amountPence: 50000, kind: 'bill' }),
    ];
    pots.pots = [
      pot({ name: 'Boiler service', dueOn: '2027-03-12', covered: true }),
      pot({ id: 'p2', name: 'Holiday', dueOn: '2027-07-10', dueCycleId: '2027-07', covered: false }),
    ];
    const y = await getYearPlan(db, ASOF);
    expect(y.oneOffs.map((o) => [o.label, o.coverage])).toEqual([
      ['Boiler service', 'covered'], ['Holiday', 'uncovered'], ['Car service', 'uncovered'], ['Mystery', 'uncovered'],
    ]);
    expect(y.oneOffSummary).toEqual({ count: 4, knownTotalPence: 26000 + 300000 + 45000, unknownAmountCount: 1, coveredCount: 1, uncoveredCount: 3, unknownCoverageCount: 0 });
    expect(y.oneOffs.find((o) => o.label === 'Car service')!.cycleId).toBe('2027-01');
  });

  it('coverage stays unknown when the pots contract is unavailable', async () => {
    await setBudget(db, ids.groc, null, 100000);
    pots.comingUp = [item({ label: 'Boiler service', date: '2027-03-12' })];
    pots.pots = 'not-implemented';
    const y = await getYearPlan(db, ASOF);
    expect(y.oneOffs.map((o) => o.coverage)).toEqual(['unknown']);
    expect(y.oneOffSummary.unknownCoverageCount).toBe(1);
  });

  it('degrades gracefully when the one-off contract is not implemented', async () => {
    await setBudget(db, ids.groc, null, 100000);
    pots.comingUp = 'not-implemented';
    pots.warnings = 'not-implemented';
    pots.pots = 'not-implemented';
    const y = await getYearPlan(db, ASOF);
    expect(y.oneOffsAvailable).toBe(false);
    expect(y.oneOffs).toEqual([]);
    expect(y.plannedTotalPence).toBe(1200000);
  });
});
