import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setBudget } from '@/features/budget/budgets';
import { listTransactions } from '@/lib/data/transactions';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { computeRecapFacts, figuresOf, latestRecap, templateRecap, writeCloseRecap } from './recap';
import { FakeLLM, finalAnswer, message } from './testkit';

let root: TestDb;
let db: Db;
let g: { groc: string; eat: string; st: string; grocIds: string[] };

beforeAll(async () => { root = await createTestDb(); });
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  const acct = await makeAccount(db);
  const st = await makeStatement(db, acct, { periodStart: '2026-10-24', periodEnd: '2026-11-23' });
  const groc = await makeCategory(db, { name: 'Groceries', bucket: 'flexible' });
  const eat = await makeCategory(db, { name: 'Eating out', bucket: 'flexible' });
  await setBudget(db, groc, null, 50000);
  await setBudget(db, eat, null, 10000);
  const tx = (cat: string | null, amountPence: number, postedOn: string, o: { isTransfer?: boolean; status?: 'staged' | 'posted' } = {}) =>
    makeTransaction(db, { statementId: st, accountId: acct, amountPence, postedOn, categoryId: cat, ...o });
  const grocIds = [await tx(groc, -30000, '2026-10-30'), await tx(groc, -22000, '2026-11-10'), await tx(groc, -10000, '2026-11-20')];
  await tx(eat, -3000, '2026-11-05');
  await tx(groc, -99999, '2026-11-05', { isTransfer: true }); // transfer: not spend
  await tx(groc, -88888, '2026-11-06', { status: 'staged' }); // not in the ledger
  await tx(groc, -77777, '2026-11-24'); // next cycle
  g = { groc, eat, st, grocIds };
});

describe('recap facts', () => {
  it('equal the ledger sums: spent, budget, over-budget amount and its source rows', async () => {
    const f = await computeRecapFacts(db, '2026-11', '2026-12-10');
    // independent ledger sum over the cycle, non-transfer, posted
    const ledger = await listTransactions(db, { from: '2026-10-24', to: '2026-11-23', status: 'posted' });
    const independent = -ledger.rows.filter((r) => !r.isTransfer).reduce((a, r) => a + r.amountPence, 0);
    expect(independent).toBe(65000);
    expect(f.spentPence).toBe(independent);
    expect(f.budgetPence).toBe(60000);
    expect(f.overBudget).toHaveLength(1);
    const o = f.overBudget[0];
    expect(o).toMatchObject({ name: 'Groceries', budgetPence: 50000, spentPence: 62000, overPence: 12000 });
    expect([...o.transactionIds].sort()).toEqual([...g.grocIds].sort());
    const rows = (await listTransactions(db, { status: 'posted' })).rows.filter((r) => o.transactionIds.includes(r.id));
    expect(-rows.reduce((a, r) => a + r.amountPence, 0)).toBe(o.spentPence);
  });

  it('shows a cycle with no budget as unknown, not zero', async () => {
    const empty = asUser(root, await createUser(root)); // a user with no budgets at all
    const f = await computeRecapFacts(empty, '2026-11', '2026-12-10');
    expect(f.budgetPence).toBeNull();
    expect(templateRecap(f)).toMatch(/No budget is set/);
  });

  it('every figure the prose may cite is in the facts', async () => {
    const f = await computeRecapFacts(db, '2026-11', '2026-12-10');
    const pence = figuresOf(f).map((k) => [k.label, k.pence]);
    expect(pence).toContainEqual(['Spent, Nov 2026', 65000]);
    expect(pence).toContainEqual(['Groceries over budget', 12000]);
  });
});

describe('writeCloseRecap', () => {
  it('writes a deterministic template recap for the statement cycle when there is no model', async () => {
    await writeCloseRecap(db, g.st, null);
    const r = (await latestRecap(db))!;
    expect(r.cycleId).toBe('2026-11');
    expect(r.source).toBe('template');
    expect(r.statementId).toBe(g.st);
    expect(r.prose).toContain('£650.00 spent of £600.00 budget, £50.00 over');
    expect(r.prose).toContain('Groceries by £120.00');
    expect(r.facts.spentPence).toBe(65000);
  });

  it('uses model prose only when every figure verifies', async () => {
    const good = new FakeLLM([finalAnswer('November: £650.00 spent against a £600.00 budget.', [
      { label: 'Spent', pence: 65000, transactionIds: [] }, { label: 'Budget', pence: 60000, transactionIds: [] },
    ])]);
    await writeCloseRecap(db, g.st, good);
    expect((await latestRecap(db))!.source).toBe('model');
    expect(good.calls[0].tools.map((t) => t.name)).toEqual(['final_answer']); // no lookup tools: facts only
  });

  it('falls back to the template when the model invents a figure, mentions an unlisted amount, or fails', async () => {
    for (const llm of [
      new FakeLLM([finalAnswer('Spent £651.00.', [{ label: 'Spent', pence: 65100, transactionIds: [] }])]),
      new FakeLLM([finalAnswer('Spent £650.00, saved £20.00.', [{ label: 'Spent', pence: 65000, transactionIds: [] }])]),
      new FakeLLM([message([{ type: 'text', text: 'no tool' }], 'end_turn')]),
      new FakeLLM([new Error('down')]),
    ]) {
      await db.query('delete from agent_recaps');
      await writeCloseRecap(db, g.st, llm);
      const r = (await latestRecap(db))!;
      expect(r.source).toBe('template');
      expect(r.prose).toContain('£650.00 spent');
    }
  });

  it('errors for an unknown statement and writes nothing', async () => {
    await expect(writeCloseRecap(db, '00000000-0000-0000-0000-000000000000', null)).rejects.toThrow(/not found/);
    expect(await latestRecap(db)).toBeNull();
  });

  it('never modifies the ledger', async () => {
    const before = await db.one<{ s: number; n: number }>('select sum(amount_pence)::bigint as s, count(*)::int as n from transactions');
    await writeCloseRecap(db, g.st, null);
    expect(await db.one('select sum(amount_pence)::bigint as s, count(*)::int as n from transactions')).toEqual(before);
  });
});
