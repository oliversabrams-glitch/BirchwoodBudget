import type { Db } from '@/lib/db/types';
import { ensureDefaults } from './categories-repo';
import { matchItems } from './rules-repo';

export type CategorySuggestion = { categoryId: string | null; subcategoryId: string | null; ruleId: string | null };

/**
 * One suggestion per input item, same order. `categoryId: null` = no rule matched (the caller queues it for
 * review); a category is never guessed.
 */
export async function suggestCategories(
  db: Db,
  items: { description: string; merchant: string | null }[],
): Promise<CategorySuggestion[]> {
  await ensureDefaults(db);
  const matches = await matchItems(db, items);
  return matches.map((m) => (m ? { categoryId: m.categoryId, subcategoryId: m.subcategoryId, ruleId: m.id } : { categoryId: null, subcategoryId: null, ruleId: null }));
}
