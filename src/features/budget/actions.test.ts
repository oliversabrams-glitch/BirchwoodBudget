import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeCategory } from '@/test/factories';
import { resetOverrideWith, saveBudgetWith } from './actions';
import { listBudgetRows } from './budgets';

let root: TestDb;
let db: Db;
let cat: string;
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

beforeAll(async () => { root = await createTestDb(); });
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  cat = await makeCategory(db, { name: 'Groceries', bucket: 'flexible' });
});

describe('saveBudgetWith', () => {
  it('parses pounds to integer pence and saves a plan row and a cycle override', async () => {
    expect(await saveBudgetWith(db, form({ categoryId: cat, scope: 'plan', amount: '900.05' }))).toMatchObject({ status: 'saved' });
    expect(await saveBudgetWith(db, form({ categoryId: cat, scope: 'cycle', cycleId: '2026-12', amount: '1,100' }))).toMatchObject({ status: 'saved' });
    const rows = await listBudgetRows(db);
    expect(rows.find((r) => r.kind === 'year_plan')!.amountPence).toBe(90005);
    expect(rows.find((r) => r.kind === 'cycle')).toMatchObject({ cycleId: '2026-12', amountPence: 110000 });
  });

  it.each([
    [{ amount: 'abc', scope: 'plan' }, /Enter an amount/],
    [{ amount: '', scope: 'plan' }, /Enter an amount/],
    [{ amount: '-5', scope: 'plan' }, /negative/],
    [{ amount: '10', scope: 'cycle' }, /Missing cycle/],
    [{ amount: '10', scope: 'cycle', cycleId: '2026-13' }, /Missing cycle/],
    [{ amount: '10', scope: 'nope' }, /where the budget applies/],
  ])('rejects %j without saving', async (fields, msg) => {
    const r = await saveBudgetWith(db, form({ categoryId: cat, ...fields }));
    expect(r.status).toBe('error');
    expect(r.message).toMatch(msg);
    expect(await listBudgetRows(db)).toHaveLength(0);
  });

  it('refuses a category that is not the editor\'s own', async () => {
    const other = asUser(root, await createUser(root));
    const r = await saveBudgetWith(other, form({ categoryId: cat, scope: 'plan', amount: '10' }));
    expect(r).toMatchObject({ status: 'error', message: 'Category not found' });
  });
});

describe('resetOverrideWith', () => {
  it('removes only the cycle override', async () => {
    await saveBudgetWith(db, form({ categoryId: cat, scope: 'plan', amount: '10' }));
    await saveBudgetWith(db, form({ categoryId: cat, scope: 'cycle', cycleId: '2026-12', amount: '20' }));
    expect((await resetOverrideWith(db, form({ categoryId: cat, cycleId: '2026-12' }))).status).toBe('saved');
    expect((await listBudgetRows(db)).map((r) => r.kind)).toEqual(['year_plan']);
    expect((await resetOverrideWith(db, form({ categoryId: cat, cycleId: 'bad' }))).status).toBe('error');
  });
});
