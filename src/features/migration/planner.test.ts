import { describe, expect, it } from 'vitest';
import { asUser, createUser } from '@/test/db';
import { applyPlanner, cycleIdForMonthColumn, planPlanner } from './planner';
import { count, setup } from './testkit';

const MONTHS = 'April,May,June,July,August,September,October,November,December,January,February,March';
const csv = (...lines: string[]) => ['Sample Planner,,,,,,,,,,,,,', `Item,Type,${MONTHS}`, ...lines].join('\n');
const row = (name: string, type: string, vals: string[]) => `${name},${type},${vals.join(',')}`;
const twelve = (v: string) => Array(12).fill(v);

describe('cycleIdForMonthColumn', () => {
  it('maps April..December to the first year and January..March to the next', () => {
    expect(cycleIdForMonthColumn(0, 2026)).toBe('2026-04');
    expect(cycleIdForMonthColumn(8, 2026)).toBe('2026-12');
    expect(cycleIdForMonthColumn(9, 2026)).toBe('2027-01');
    expect(cycleIdForMonthColumn(11, 2026)).toBe('2027-03');
  });
});

describe('planPlanner', () => {
  it('rejects a file whose month header is missing, writing nothing', async () => {
    const { db } = await setup();
    const { report, writes } = await planPlanner(db, 'Item,Type,Jan,Feb\nx,y,1,2', { firstYear: 2026 });
    expect(report.rejected).toMatch(/header not found/);
    expect(writes).toEqual([]);
  });

  it('rejects unknown columns after the months unless explicitly ignored', async () => {
    const { db } = await setup();
    const text = `Item,Type,${MONTHS},Annual\nEXPENSES\n${row('Groceries', 'Regular', twelve('100'))},9999`;
    expect((await planPlanner(db, text, { firstYear: 2026 })).report.rejected).toMatch(/unknown column/);
    const ok = await planPlanner(db, text, { firstYear: 2026, ignoreExtraColumns: true });
    expect(ok.report.rejected).toBeNull();
    expect(ok.writes).toHaveLength(12);
    expect(ok.report.notes.join(' ')).toMatch(/ignored 1 extra column/);
  });

  it('rejects a bad --first-year', async () => {
    const { db } = await setup();
    expect((await planPlanner(db, csv(), { firstYear: Number.NaN })).report.rejected).toMatch(/first-year/);
  });

  it('maps expense rows to cycle budgets in pence and skips income, totals, headers and unknown categories', async () => {
    const { db, cats } = await setup();
    const text = csv(
      'INCOME,,,,,,,,,,,,,',
      row('Groceries', 'Regular', twelve('1,000.00')), // in the income section: must be skipped
      'EXPENSES,,,,,,,,,,,,,',
      'HOME,,,,,,,,,,,,,',
      row('Groceries', 'Regular', ['450', '450.5', '', '0', ...Array(8).fill('12.34')]),
      row('Mystery', 'Regular', twelve('1.00')),
      row('Utilities', 'Periodic', ['abc', ...Array(11).fill('5')]),
      row('TOTAL', '', twelve('9999')),
    );
    const { report, writes } = await planPlanner(db, text, { firstYear: 2026 });
    expect(report.rejected).toBeNull();
    const g = writes.filter((w) => w.categoryId === cats.Groceries);
    expect(g.map((w) => [w.cycleId, w.amountPence])).toEqual([
      ['2026-04', 45000], ['2026-05', 45050], ['2026-07', 0],
      ...['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03'].map((c) => [c, 1234]),
    ]);
    expect(report.skips.income_row_not_budgeted).toHaveLength(1);
    expect(report.skips.no_category_with_that_name).toHaveLength(1);
    expect(report.skips.unreadable_amount).toHaveLength(1);
    expect(writes.some((w) => w.categoryId === cats.Utilities)).toBe(false);
    expect(report.writes.budgets).toBe(writes.length);
  });

  it('dry run writes nothing; apply writes the planned rows; a re-run skips what is already there', async () => {
    const { db, cats } = await setup();
    const text = csv('EXPENSES,,,,,,,,,,,,,', row('Groceries', 'Regular', twelve('100')));
    const first = await planPlanner(db, text, { firstYear: 2026 });
    expect(await count(db, 'budgets')).toBe(0);
    await applyPlanner(db, first.writes);
    expect(await count(db, 'budgets')).toBe(12);
    const stored = await db.one<{ amount_pence: number; kind: string }>('select amount_pence, kind from budgets where cycle_id = $1 and category_id = $2', ['2027-03', cats.Groceries]);
    expect(stored).toEqual({ amount_pence: 10000, kind: 'cycle' });
    const again = await planPlanner(db, text, { firstYear: 2026 });
    expect(again.writes).toEqual([]);
    expect(again.report.skips.budget_already_present).toHaveLength(12);
  });

  it('writes under the importing user only (another user sees nothing)', async () => {
    const { root, db } = await setup();
    const other = asUser(root, await createUser(root));
    const { writes } = await planPlanner(db, csv('EXPENSES,,,,,,,,,,,,,', row('Groceries', 'Regular', twelve('1'))), { firstYear: 2026 });
    await applyPlanner(db, writes);
    expect(await count(other, 'budgets')).toBe(0);
  });
});
