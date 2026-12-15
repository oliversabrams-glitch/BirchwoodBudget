import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { detectSubscriptions } from '@/features/subscriptions/api';
import { setSubscriptionIgnored } from '@/features/subscriptions/repo';
import { setSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { getTopPointers } from './api';
import { computeInsights, computePointers, listStoredPointers, overBudgetPointers } from './repo';

const TODAY = '2026-12-10'; // last closed cycle 2026-11; the 12-cycle window is 2025-12 .. 2026-11

let root: TestDb;
let db: Db;
let acct: string;
let stmt: string;
let cat: string;

beforeAll(async () => {
  root = await createTestDb();
});
afterAll(async () => {
  await root.pg.close();
});
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  acct = await makeAccount(db);
  stmt = await makeStatement(db, acct);
  cat = await makeCategory(db, { name: 'Eating out', bucket: 'flexible' });
  await setSetting(db, 'insight_min_annual_pence', 0);
});

const budget = (categoryId: string, pence: number, cycleId?: string) =>
  db.query(`insert into budgets (category_id, cycle_id, amount_pence, kind) values ($1, $2, $3, $4)`, [categoryId, cycleId ?? null, pence, cycleId ? 'cycle' : 'year_plan']);
/** Spend (positive) or refund (negative) in a cycle: dated the 10th of the cycle's end month, which is inside it. */
const spend = (cycleId: string, pence: number, o: { categoryId?: string; isTransfer?: boolean; status?: 'posted' | 'staged' } = {}) =>
  makeTransaction(db, { statementId: stmt, accountId: acct, amountPence: -pence, postedOn: `${cycleId}-10`, categoryId: o.categoryId ?? cat, isTransfer: o.isTransfer, status: o.status });

describe('over-budget pointers', () => {
  it('saving = sum of (actual - budget) over the cycles that went over; under and equal cycles add nothing', async () => {
    await budget(cat, 10000);
    await spend('2026-11', 60000); // over 50000
    await spend('2026-10', 35000); // over 25000
    await spend('2026-09', 9000); // under
    await spend('2026-08', 10000); // exactly on budget
    await spend('2025-11', 999999); // outside the 12-cycle window
    const [p] = await overBudgetPointers(db, TODAY);
    expect(p.annualSavingPence).toBe(75000);
    expect(p.evidence.cycles).toEqual([
      { cycleId: '2026-10', actualPence: 35000, budgetPence: 10000, overPence: 25000 },
      { cycleId: '2026-11', actualPence: 60000, budgetPence: 10000, overPence: 50000 },
    ]);
    expect(Number.isInteger(p.annualSavingPence)).toBe(true);
    expect(p.title).toContain('2 of the last 12 cycles');
  });

  it('evidence link goes to the Query screen for the worst cycle', async () => {
    await budget(cat, 10000);
    await spend('2026-11', 60000);
    await spend('2026-03', 20000);
    const [p] = await overBudgetPointers(db, TODAY);
    expect(p.href).toBe(`/query?category=${cat}&cycle=2026-11`);
  });

  it('only cycles over by MORE than the over-budget threshold count', async () => {
    await budget(cat, 10000);
    await spend('2026-11', 60000); // over 50000
    await spend('2026-10', 35000); // over 25000
    await setSetting(db, 'insight_overbudget_min_pence', 25000); // 25000 is not "more than" 25000
    const [p] = await overBudgetPointers(db, TODAY);
    expect(p.annualSavingPence).toBe(50000);
    expect(p.evidence.cycles).toHaveLength(1);
    await setSetting(db, 'insight_overbudget_min_pence', 50000);
    expect(await overBudgetPointers(db, TODAY)).toEqual([]);
  });

  it('hides pointers under the minimum annual saving (shown at exactly the minimum)', async () => {
    await budget(cat, 10000);
    await spend('2026-11', 19999); // over 9999
    await setSetting(db, 'insight_min_annual_pence', 10000);
    expect(await overBudgetPointers(db, TODAY)).toEqual([]);
    await spend('2026-10', 10001); // over 1 more pence: total 10000
    expect((await overBudgetPointers(db, TODAY))[0].annualSavingPence).toBe(10000);
  });

  it('a cycle budget overrides the year plan; refunds net off; transfers and staged rows are ignored', async () => {
    await budget(cat, 10000);
    await budget(cat, 70000, '2026-11'); // this cycle's own budget is higher: 60000 spend is under it
    await spend('2026-11', 60000);
    await spend('2026-10', 45000);
    await spend('2026-10', -20000); // refund: net 25000, over 15000
    await spend('2026-10', 500000, { isTransfer: true });
    await spend('2026-10', 500000, { status: 'staged' });
    const [p] = await overBudgetPointers(db, TODAY);
    expect(p.evidence.cycles).toEqual([{ cycleId: '2026-10', actualPence: 25000, budgetPence: 10000, overPence: 15000 }]);
    expect(p.annualSavingPence).toBe(15000);
  });

  it('a category with no budget never produces a pointer', async () => {
    await spend('2026-11', 999999);
    expect(await overBudgetPointers(db, TODAY)).toEqual([]);
  });
});

describe('subscription pointers and the stored insights', () => {
  const sub = async (merchant: string, amounts: number[], dates: string[], on = acct) => {
    for (const [i, d] of dates.entries()) await makeTransaction(db, { statementId: stmt, accountId: on, amountPence: -amounts[i], postedOn: d, merchant, description: merchant.toUpperCase() });
  };
  const months = ['2026-08-06', '2026-09-06', '2026-10-06', '2026-11-06'];

  it('price rise: per-year figure is the rise times charges a year, with the rise transaction as evidence', async () => {
    await sub('StreamBox', [1799, 1799, 1899, 1899], months);
    await detectSubscriptions(db);
    const ps = await computePointers(db, TODAY);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ kind: 'sub_price_rise', annualSavingPence: 1200 });
    const rise = await db.one<{ id: string }>(`select id from transactions where merchant = 'StreamBox' and posted_on = '2026-10-06'`);
    expect(ps[0].href).toBe(`/query?tx=${rise.id}`);
    expect(ps[0].evidence.txIds).toEqual([rise.id]);
  });

  it('duplicate in one cycle points at the extra charge; the annual figure is one copy', async () => {
    await sub('AudioBooks Plus', [899, 899, 899, 899, 899], ['2026-08-18', '2026-09-18', '2026-10-18', '2026-11-18', '2026-11-21']);
    await detectSubscriptions(db);
    const [p] = await computePointers(db, TODAY);
    const extra = await db.one<{ id: string }>(`select id from transactions where posted_on = '2026-11-21'`);
    expect(p).toMatchObject({ kind: 'sub_duplicate', annualSavingPence: 10788, href: `/query?tx=${extra.id}` });
  });

  it('an ignored subscription produces no pointer', async () => {
    await sub('StreamBox', [1799, 1799, 1899, 1899], months);
    await detectSubscriptions(db);
    const id = (await db.one<{ id: string }>('select id from subscriptions')).id;
    await setSubscriptionIgnored(db, id, true);
    expect(await computePointers(db, TODAY)).toEqual([]);
  });

  it('one pointer per subscription: a flagged-twice sub is not double counted', async () => {
    await sub('AudioBooks Plus', [899, 899, 899, 1099, 1099], ['2026-08-18', '2026-09-18', '2026-10-18', '2026-11-18', '2026-11-21']);
    await detectSubscriptions(db);
    expect((await computePointers(db, TODAY)).filter((p) => p.title.includes('AudioBooks'))).toHaveLength(1);
  });

  it('same merchant on two accounts: one pointer, on the cheaper copy', async () => {
    const other = await makeAccount(db, { name: 'Card', institution: 'amex', kind: 'credit_card', maskLast4: '5678' });
    await sub('StreamBox', [1899, 1899, 1899, 1899], months);
    await sub('StreamBox', [999, 999, 999, 999], months, other);
    await detectSubscriptions(db);
    const ps = (await computePointers(db, TODAY)).filter((p) => p.kind === 'sub_duplicate');
    expect(ps).toHaveLength(1);
    expect(ps[0].annualSavingPence).toBe(999 * 12);
  });

  it('stores pointers idempotently, drops stale ones, and honours dismissals', async () => {
    await budget(cat, 10000);
    await spend('2026-11', 60000);
    await computeInsights(db, TODAY);
    const first = await listStoredPointers(db);
    await computeInsights(db, TODAY);
    const second = await listStoredPointers(db);
    expect(second.map((p) => p.id)).toEqual(first.map((p) => p.id));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ kind: 'over_budget', annualSavingPence: 50000, href: `/query?category=${cat}&cycle=2026-11` });

    await setSetting(db, 'insight_min_annual_pence', 100000); // now below threshold: pointer disappears
    await computeInsights(db, TODAY);
    expect(await listStoredPointers(db)).toEqual([]);

    await setSetting(db, 'insight_min_annual_pence', 0);
    await computeInsights(db, TODAY);
    await db.query('update insights set dismissed_at = now()');
    await computeInsights(db, TODAY);
    expect(await listStoredPointers(db)).toEqual([]);
  });

  it('getTopPointers returns the n largest first, with the evidence link', async () => {
    const cat2 = await makeCategory(db, { name: 'Fuel', bucket: 'flexible' });
    await budget(cat, 10000);
    await budget(cat2, 10000);
    await spend('2026-11', 60000);
    await spend('2026-11', 30000, { categoryId: cat2 });
    await sub('StreamBox', [1799, 1799, 1899, 1899], months);
    await detectSubscriptions(db);
    const all = await getTopPointers(db, 10);
    expect(all.map((p) => p.annualSavingPence)).toEqual([...all.map((p) => p.annualSavingPence)].sort((a, b) => b - a));
    const top = await getTopPointers(db, 1);
    expect(top).toHaveLength(1);
    expect(top[0].evidenceHref).toMatch(/^\/query\?/);
    expect(await getTopPointers(db, 0)).toEqual([]);
  });

  it('is isolated per user', async () => {
    await budget(cat, 10000);
    await spend('2026-11', 60000);
    await computeInsights(db, TODAY);
    const other = asUser(root, await createUser(root));
    expect(await listStoredPointers(other)).toEqual([]);
    expect(await other.query('select * from insights')).toEqual([]);
  });
});
