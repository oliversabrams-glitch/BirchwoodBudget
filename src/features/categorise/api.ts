/** CONTRACT (Wave 0). Owned by the Categorisation lane (B), which replaces the bodies. Other lanes import this. */
import type { Db } from '@/lib/db/types';
import { NotImplemented } from '@/lib/types';

export type CategorySuggestion = { categoryId: string | null; subcategoryId: string | null; ruleId: string | null };

/**
 * One suggestion per input item, in the same order. `categoryId: null` = no rule matched (goes to the review queue);
 * a category is never guessed.
 */
export async function suggestCategories(
  db: Db,
  items: { description: string; merchant: string | null }[],
): Promise<CategorySuggestion[]> {
  void db;
  return items.map(() => ({ categoryId: null, subcategoryId: null, ruleId: null })); // STUB until lane B: nothing matches
}

/** Records the user's correction (history row; may propose a learned rule). */
export async function recordCorrection(
  db: Db,
  transactionId: string,
  categoryId: string,
  subcategoryId: string | null,
): Promise<void> {
  void db;
  void transactionId;
  void categoryId;
  void subcategoryId;
  throw new NotImplemented('categorise.recordCorrection');
}
