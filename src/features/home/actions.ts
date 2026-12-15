'use server';
import { revalidatePath } from 'next/cache';
import { planCycleAroundWarning } from '@/features/pots/api';
import { getDb } from '@/lib/db';
import { NotImplemented } from '@/lib/types';

export type PlanState = { status: 'idle' | 'done' | 'unavailable' | 'error'; message: string | null };

/** "Plan the cycle around it". Lane E implements the plan; until then this reports "Not available yet". */
export async function planAroundWarning(_prev: PlanState, formData: FormData): Promise<PlanState> {
  const potId = formData.get('potId');
  const cycleId = formData.get('cycleId');
  if (typeof potId !== 'string' || !potId || typeof cycleId !== 'string' || !/^\d{4}-\d{2}$/.test(cycleId)) {
    return { status: 'error', message: 'Could not tell which one-off to plan around.' };
  }
  try {
    await planCycleAroundWarning(await getDb(), potId, cycleId);
  } catch (e) {
    if (e instanceof NotImplemented) return { status: 'unavailable', message: 'Not available yet' };
    return { status: 'error', message: 'Could not save the plan. Try again.' };
  }
  revalidatePath('/');
  return { status: 'done', message: null };
}
