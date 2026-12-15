'use server';
import { revalidatePath } from 'next/cache';
import { recordCorrection } from '@/features/categorise/api';
import { listCategories } from '@/lib/data/categories';
import { getDb } from '@/lib/db';
import { NotImplemented } from '@/lib/types';

export interface RecategoriseResult {
  ok: boolean;
  message: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Re-categorise one transaction through Lane B's contract (`recordCorrection`). Nothing is written here directly. */
export async function recategorise(transactionId: string, categoryId: string, subcategoryId: string | null): Promise<RecategoriseResult> {
  if (!UUID.test(transactionId) || !UUID.test(categoryId) || (subcategoryId !== null && !UUID.test(subcategoryId))) {
    return { ok: false, message: 'That selection is not valid.' };
  }
  const db = await getDb();
  const all = await listCategories(db);
  const cat = all.find((c) => c.id === categoryId && c.parentId === null);
  if (!cat) return { ok: false, message: 'Pick a category.' };
  if (subcategoryId !== null && !all.some((c) => c.id === subcategoryId && c.parentId === categoryId)) {
    return { ok: false, message: 'That sub-category does not belong to the chosen category.' };
  }
  try {
    await recordCorrection(db, transactionId, categoryId, subcategoryId);
  } catch (e) {
    if (e instanceof NotImplemented) return { ok: false, message: 'Re-categorising is not available yet.' };
    return { ok: false, message: e instanceof Error ? e.message : 'Could not save the change.' };
  }
  revalidatePath('/query');
  revalidatePath('/spending');
  return { ok: true, message: 'Saved.' };
}
