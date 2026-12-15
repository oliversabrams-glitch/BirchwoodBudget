import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cycleById } from '@/lib/cycles';
import { listCategories } from '@/lib/data/categories';
import { setCycleStartDay } from '@/lib/data/cycle';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { getBucketTotalsByCycle } from './api';
import {
  averagePence, buildSpendHistory, compareToAverage, fetchBudgets, fetchSpendDays, fetchUncategorisedInflow, heatLevel,
  historyCycles, sharePercent,
} from './spend';

let root: TestDb;
let db: Db;
let acct: string;
let stmt: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  root = await createTestDb();
  db = asUser(root, await createUser(root));
  acct = await makeAccount(db);
  stmt = await makeStatement(db, acct);
  ids.mortgage = await makeCategory(db, { name: 'Mortgage', bucket: 'fixed' });
  ids.groceries = await makeCategory(db, { name: 'Groceries', bucket: 'flexible' });
  ids.supermarkets = await makeCategory(db, { name: 'Supermarkets', parentId: ids.groceries });
  ids.delivery = await makeCategory(db, { name: 'Online delivery', parentId: ids.groceries });
  ids.pots = await makeCategory(db, { name: 'One-off pots', bucket: 'non_monthly' });
  ids.salary = await makeCategory(db, { name: 'Salary', bucket: 'income' });
  ids.xfer = await makeCategory(db, { name: 'Transfers', bucket: 'transfer' });
  const tx = (amountPence: number, postedOn: string, o: { cat?: string; sub?: string; transfer?: boolean; status?: 'staged' | 'posted' } = {}) =>
    makeTransaction(db, {
      statementId: stmt, accountId: acct, amountPence, postedOn, categoryId: o.cat ?? null, subcategoryId: o.sub ?? null,
      isTransfer: o.transfer, status: o.status,
    });
  // Cycle 2026-11 (start day 24): 2026-10-24 .. 2026-11-23
  await tx(-100000, '2026-11-01', { cat: ids.mortgage });
  await tx(-5000, '2026-10-24', { cat: ids.groceries, sub: ids.supermarkets }); // first day of the cycle
  await tx(-2500, '2026-11-23', { cat: ids.groceries, sub: ids.delivery }); // last day of the cycle
  await tx(-1000, '2026-11-10', { cat: ids.groceries }); // no sub-category
  await tx(+1500, '2026-11-12', { cat: ids.groceries, sub: ids.supermarkets }); // refund nets against Groceries
  await tx(-3000, '2026-11-05', { cat: ids.pots });
  await tx(+300000, '2026-11-02', { cat: ids.salary }); // income: excluded
  await tx(-20000, '2026-11-03', { cat: ids.xfer, transfer: true }); // transfer: excluded
  await tx(-20000, '2026-11-04', { transfer: true }); // uncategorised transfer: excluded
  await tx(-999, '2026-11-06', { cat: ids.groceries, sub: ids.supermarkets, status: 'staged' }); // not the ledger
  await tx(-1234, '2026-11-07'); // uncategorised spend
  await tx(+5000, '2026-11-08'); // uncategorised money in: not spend
  // Cycle 2026-10: 2026-09-24 .. 2026-10-23
  await tx(-100000, '2026-10-01', { cat: ids.mortgage });
  await tx(-4000, '2026-10-23', { cat: ids.groceries, sub: ids.supermarkets });
  // Outside any of the cycles used below
  await tx(-77777, '2026-12-01', { cat: ids.groceries });
});
afterAll(async () => { await root.pg.close(); });

describe('spend definition', () => {
  it('counts only posted, non-transfer, spending-bucket rows; refunds net; uncategorised is its own thing', async () => {
    const rows = await fetchSpendDays(db, '2026-10-24', '2026-11-23');
    const byCat = (id: string | null) => rows.filter((r) => r.categoryId === id).reduce((a, r) => a + r.spentPence, 0);
    expect(byCat(ids.mortgage)).toBe(100000);
    expect(byCat(ids.groceries)).toBe(5000 + 2500 + 1000 - 1500); // staged -999 is not in the ledger
    expect(byCat(ids.pots)).toBe(3000);
    expect(byCat(ids.salary)).toBe(0);
    expect(byCat(ids.xfer)).toBe(0);
    expect(byCat(null)).toBe(1234); // the uncategorised transfer and the uncategorised money in are not spend
  });

  it('reports uncategorised money in separately instead of netting it against spend', async () => {
    expect(await fetchUncategorisedInflow(db, '2026-10-24', '2026-11-23')).toEqual({ pence: 5000, count: 1 });
  });

  it('is bounded by the date range inclusively', async () => {
    const rows = await fetchSpendDays(db, '2026-11-23', '2026-11-23');
    expect(rows).toHaveLength(1);
    expect(rows[0].spentPence).toBe(2500);
  });
});

describe('buildSpendHistory', () => {
  it('assigns first and last day to the cycle and keeps sub-categories summing to the category', async () => {
    const cats = await listCategories(db, { includeArchived: true });
    const cycles = historyCycles('2026-11', 24);
    expect(cycles).toHaveLength(12);
    expect(cycles[11].id).toBe('2026-11');
    const rows = await fetchSpendDays(db, cycles[0].start, cycles[11].end);
    const h = buildSpendHistory(rows, cycles, cats);
    const groceries = h.categories.find((c) => c.id === ids.groceries)!;
    expect(groceries.perCycle[11]).toBe(7000);
    expect(groceries.perCycle[10]).toBe(4000); // 2026-10-23 is the last day of the previous cycle
    expect(groceries.perCycle[0]).toBe(0);
    // 2026-12-01 is outside the 12 cycles ending 2026-11
    expect(groceries.totalPence).toBe(11000);
    expect(groceries.subs.reduce((a, s) => a + s.totalPence, 0)).toBe(groceries.totalPence);
    for (let i = 0; i < 12; i++) expect(groceries.subs.reduce((a, s) => a + s.perCycle[i], 0)).toBe(groceries.perCycle[i]);
    expect(groceries.subs.map((s) => s.name)).toEqual(['Online delivery', 'Supermarkets', 'No sub-category']);
  });

  it('shows Uncategorised as its own row and totals every row, never dropping spend', async () => {
    const cats = await listCategories(db, { includeArchived: true });
    const cycles = historyCycles('2026-11', 24);
    const h = buildSpendHistory(await fetchSpendDays(db, cycles[0].start, cycles[11].end), cycles, cats);
    const un = h.categories.find((c) => c.id === null)!;
    expect(un.name).toBe('Uncategorised');
    expect(un.perCycle[11]).toBe(1234);
    expect(h.categories[h.categories.length - 1]).toBe(un);
    expect(h.cycleTotals[11]).toBe(100000 + 7000 + 3000 + 1234);
    expect(h.cycleTotals[11]).toBe(h.categories.reduce((a, c) => a + c.perCycle[11], 0));
    expect(h.bucketTotals.fixed[11]).toBe(100000);
    expect(h.bucketTotals.non_monthly[11]).toBe(3000);
    expect(h.bucketTotals.flexible[11]).toBe(7000);
    expect(h.bucketTotals.uncategorised[11]).toBe(1234);
    // income and transfer categories never appear as spend rows
    expect(h.categories.map((c) => c.name)).not.toContain('Salary');
    expect(h.categories.map((c) => c.name)).not.toContain('Transfers');
  });

  it('orders categories fixed, non-monthly, flexible, then Uncategorised', async () => {
    const cats = await listCategories(db, { includeArchived: true });
    const cycles = historyCycles('2026-11', 24);
    const h = buildSpendHistory(await fetchSpendDays(db, cycles[0].start, cycles[11].end), cycles, cats);
    expect(h.categories.map((c) => c.name)).toEqual(['Mortgage', 'One-off pots', 'Groceries', 'Uncategorised']);
  });

  it('is pure: no rows gives zeros for every category and no Uncategorised row', async () => {
    const cats = await listCategories(db, { includeArchived: true });
    const h = buildSpendHistory([], historyCycles('2026-11', 24), cats);
    expect(h.categories.map((c) => c.name)).toEqual(['Mortgage', 'One-off pots', 'Groceries']);
    expect(h.cycleTotals).toEqual(Array(12).fill(0));
  });
});

describe('cycle boundaries follow the start day setting', () => {
  it('re-cuts the same rows when the start day changes', async () => {
    const own = asUser(root, await createUser(root));
    const a = await makeAccount(own);
    const s = await makeStatement(own, a);
    const cat = await makeCategory(own, { bucket: 'flexible' });
    await makeTransaction(own, { statementId: s, accountId: a, amountPence: -1000, postedOn: '2026-10-20', categoryId: cat });
    await makeTransaction(own, { statementId: s, accountId: a, amountPence: -2000, postedOn: '2026-10-25', categoryId: cat });
    // Default start day 24: 10-20 is in cycle 2026-10, 10-25 in cycle 2026-11.
    let t = await getBucketTotalsByCycle(own, ['2026-10', '2026-11']);
    expect(t).toEqual([
      { cycleId: '2026-10', bucket: 'flexible', spentPence: 1000 },
      { cycleId: '2026-11', bucket: 'flexible', spentPence: 2000 },
    ]);
    await setCycleStartDay(own, 1, '2026-01-01'); // calendar months: both rows are in 2026-10
    t = await getBucketTotalsByCycle(own, ['2026-10', '2026-11']);
    expect(t).toEqual([{ cycleId: '2026-10', bucket: 'flexible', spentPence: 3000 }]);
    expect(cycleById('2026-10', 1).start).toBe('2026-10-01');
  });
});

describe('getBucketTotalsByCycle (feeds Home)', () => {
  it('uses the same definition: positive pence per bucket, no income, transfers or uncategorised', async () => {
    const t = await getBucketTotalsByCycle(db, ['2026-11']);
    expect(t).toEqual([
      { cycleId: '2026-11', bucket: 'fixed', spentPence: 100000 },
      { cycleId: '2026-11', bucket: 'non_monthly', spentPence: 3000 },
      { cycleId: '2026-11', bucket: 'flexible', spentPence: 7000 },
    ]);
  });
  it('returns nothing for no cycles, omits empty cycles, and ignores cycles not asked for', async () => {
    expect(await getBucketTotalsByCycle(db, [])).toEqual([]);
    expect(await getBucketTotalsByCycle(db, ['2020-01'])).toEqual([]);
    const t = await getBucketTotalsByCycle(db, ['2026-10']);
    expect(t.map((x) => x.cycleId)).toEqual(['2026-10', '2026-10']);
  });
  it('does not see another user\'s spending', async () => {
    const other = asUser(root, await createUser(root));
    expect(await getBucketTotalsByCycle(other, ['2026-11'])).toEqual([]);
  });
});

describe('budgets', () => {
  it('a cycle row overrides the year plan; no budget means null', async () => {
    await db.query("insert into budgets (category_id, amount_pence, kind) values ($1, 90000, 'year_plan')", [ids.groceries]);
    await db.query("insert into budgets (category_id, cycle_id, amount_pence, kind) values ($1, '2026-11', 95000, 'cycle')", [ids.groceries]);
    const b = await fetchBudgets(db, ['2026-09', '2026-10', '2026-11']);
    expect(b.get(ids.groceries)).toEqual([90000, 90000, 95000]);
    expect(b.get(ids.mortgage)).toBeUndefined();
  });
});

describe('comparison maths (integer)', () => {
  it('averages over 12 cycles and compares within the 15% band exactly', () => {
    expect(averagePence(120000)).toBe(10000);
    // average 10000: 11500 is exactly +15% => in line; 11501 is above; 8500 in line; 8499 below
    expect(compareToAverage(11500, 120000).standing).toBe('in_line');
    expect(compareToAverage(11501, 120000).standing).toBe('above');
    expect(compareToAverage(8500, 120000).standing).toBe('in_line');
    expect(compareToAverage(8499, 120000).standing).toBe('below');
    expect(compareToAverage(12000, 120000)).toEqual({ standing: 'above', diffPence: 2000, percent: 20 });
  });
  it('has no basis to compare when the 12-cycle total is not positive', () => {
    expect(compareToAverage(500, 0)).toEqual({ standing: 'unknown', diffPence: null, percent: null });
    expect(compareToAverage(500, -100).standing).toBe('unknown');
    expect(heatLevel(500, 0)).toBe('none');
    expect(sharePercent(5, 0)).toBeNull();
    expect(sharePercent(1, 4)).toBe(25);
  });
  it('bands heat at +15%, +5%, -5%, -15% of the average', () => {
    expect(heatLevel(11600, 120000)).toBe('high');
    expect(heatLevel(11500, 120000)).toBe('mid_high');
    expect(heatLevel(10500, 120000)).toBe('none');
    expect(heatLevel(10501, 120000)).toBe('mid_high');
    expect(heatLevel(9499, 120000)).toBe('mid_low');
    expect(heatLevel(9500, 120000)).toBe('none');
    expect(heatLevel(8499, 120000)).toBe('low');
  });
});
