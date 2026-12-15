'use server';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { MoneyParseError, parsePence } from '@/lib/money';
import { BudgetEditError, clearCycleOverride, setBudget } from './budgets';
import type { Db } from '@/lib/db/types';

export interface BudgetEditState {
  status: 'idle' | 'saved' | 'error';
  message: string | null;
}

const CYCLE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/** Form fields: categoryId, amount (pounds, e.g. 250 or 250.00), scope ('plan' | 'cycle'), cycleId (needed for 'cycle'). */
export async function saveBudgetWith(db: Db, formData: FormData): Promise<BudgetEditState> {
  const categoryId = formData.get('categoryId');
  const scope = formData.get('scope');
  const cycleId = formData.get('cycleId');
  const amount = formData.get('amount');
  if (typeof categoryId !== 'string' || categoryId === '') return { status: 'error', message: 'Missing category.' };
  if (scope !== 'plan' && scope !== 'cycle') return { status: 'error', message: 'Choose where the budget applies.' };
  if (scope === 'cycle' && (typeof cycleId !== 'string' || !CYCLE_RE.test(cycleId))) return { status: 'error', message: 'Missing cycle.' };
  if (typeof amount !== 'string' || amount.trim() === '') return { status: 'error', message: 'Enter an amount like 250 or 250.00.' };
  let pence: number;
  try {
    pence = parsePence(amount.trim());
  } catch (e) {
    if (e instanceof MoneyParseError) return { status: 'error', message: 'Enter an amount like 250 or 250.00.' };
    throw e;
  }
  try {
    await setBudget(db, categoryId, scope === 'plan' ? null : (cycleId as string), pence);
  } catch (e) {
    if (e instanceof BudgetEditError) return { status: 'error', message: e.message };
    throw e;
  }
  return { status: 'saved', message: 'Saved.' };
}

export async function saveBudget(_prev: BudgetEditState, formData: FormData): Promise<BudgetEditState> {
  const result = await saveBudgetWith(await getDb(), formData);
  if (result.status === 'saved') revalidatePath('/budget');
  return result;
}

/** Form fields: categoryId, cycleId. Removes the override so the cycle uses the year plan again. */
export async function resetOverrideWith(db: Db, formData: FormData): Promise<BudgetEditState> {
  const categoryId = formData.get('categoryId');
  const cycleId = formData.get('cycleId');
  if (typeof categoryId !== 'string' || typeof cycleId !== 'string' || !CYCLE_RE.test(cycleId)) return { status: 'error', message: 'Missing category or cycle.' };
  await clearCycleOverride(db, categoryId, cycleId);
  return { status: 'saved', message: 'Back on the year plan.' };
}

export async function resetOverride(_prev: BudgetEditState, formData: FormData): Promise<BudgetEditState> {
  const result = await resetOverrideWith(await getDb(), formData);
  if (result.status === 'saved') revalidatePath('/budget');
  return result;
}
