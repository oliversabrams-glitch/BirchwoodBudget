/** Budget rows: repository functions and the pure override-vs-plan resolution. */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import { assertPence } from '@/lib/money';
import type { CycleId } from '@/lib/types';

export interface BudgetRow {
  categoryId: string;
  /** null on a year_plan row. */
  cycleId: CycleId | null;
  amountPence: Pence;
  kind: 'year_plan' | 'cycle';
}

export interface ResolvedBudget {
  pence: Pence;
  /** 'cycle' = override for this cycle; 'plan' = the year-plan default. */
  source: 'cycle' | 'plan';
}

export async function listBudgetRows(db: Db): Promise<BudgetRow[]> {
  const rows = await db.query<{ category_id: string; cycle_id: string | null; amount_pence: number; kind: 'year_plan' | 'cycle' }>(
    'select category_id, cycle_id, amount_pence, kind from budgets',
  );
  return rows.map((r) => ({ categoryId: r.category_id, cycleId: r.cycle_id, amountPence: Number(r.amount_pence), kind: r.kind }));
}

/** A cycle row overrides the year plan for that category and cycle; otherwise the year plan applies; else no budget. */
export function resolveBudgets(rows: readonly BudgetRow[], cycleId: CycleId): Map<string, ResolvedBudget> {
  const out = new Map<string, ResolvedBudget>();
  for (const r of rows) if (r.kind === 'year_plan') out.set(r.categoryId, { pence: r.amountPence, source: 'plan' });
  for (const r of rows) if (r.kind === 'cycle' && r.cycleId === cycleId) out.set(r.categoryId, { pence: r.amountPence, source: 'cycle' });
  return out;
}

export class BudgetEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BudgetEditError';
  }
}

async function assertBudgetableCategory(db: Db, categoryId: string): Promise<void> {
  const c = await db.maybeOne<{ parent_id: string | null; bucket: string }>('select parent_id, bucket from categories where id = $1', [categoryId]);
  if (!c) throw new BudgetEditError('Category not found');
  if (c.parent_id !== null) throw new BudgetEditError('Budgets are set on top-level categories, not sub-categories');
  if (!['fixed', 'non_monthly', 'flexible'].includes(c.bucket)) throw new BudgetEditError('Income and transfers are not budgeted');
}

/**
 * Sets the year-plan default (cycleId null) or a per-cycle override for a top-level budgeted category.
 * Amounts are integer pence >= 0.
 */
export async function setBudget(db: Db, categoryId: string, cycleId: CycleId | null, amountPence: Pence): Promise<void> {
  assertPence(amountPence);
  if (amountPence < 0) throw new BudgetEditError('A budget cannot be negative');
  if (cycleId !== null && !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(cycleId)) throw new BudgetEditError('Invalid cycle');
  await db.tx(async (tx) => {
    await assertBudgetableCategory(tx, categoryId);
    const kind = cycleId === null ? 'year_plan' : 'cycle';
    const existing = await tx.maybeOne<{ id: string }>(
      'select id from budgets where category_id = $1 and kind = $2 and cycle_id is not distinct from $3::text',
      [categoryId, kind, cycleId],
    );
    if (existing) await tx.query('update budgets set amount_pence = $1 where id = $2', [amountPence, existing.id]);
    else await tx.query('insert into budgets (category_id, cycle_id, amount_pence, kind) values ($1, $2, $3, $4)', [categoryId, cycleId, amountPence, kind]);
  });
}

/** Removes a per-cycle override so the cycle falls back to the year plan. Returns whether one existed. */
export async function clearCycleOverride(db: Db, categoryId: string, cycleId: CycleId): Promise<boolean> {
  const rows = await db.query("delete from budgets where category_id = $1 and kind = 'cycle' and cycle_id = $2 returning id", [categoryId, cycleId]);
  return rows.length > 0;
}
