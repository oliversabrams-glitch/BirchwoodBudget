/** Read-only category lookup used by the sheet importers (top-level categories only; matching is by exact name). */
import type { Db } from '@/lib/db/types';
import { normaliseName } from './values';

export type CategoryLookup = {
  /** id, 'none' (no top-level category of that name) or 'ambiguous'. */
  find(name: string): string | 'none' | 'ambiguous';
};

export async function loadCategoryLookup(db: Db): Promise<CategoryLookup> {
  const rows = await db.query<{ id: string; name: string }>('select id, name from categories where parent_id is null and not archived');
  const byName = new Map<string, string[]>();
  for (const r of rows) byName.set(normaliseName(r.name), [...(byName.get(normaliseName(r.name)) ?? []), r.id]);
  return {
    find(name) {
      const ids = byName.get(normaliseName(name)) ?? [];
      return ids.length === 0 ? 'none' : ids.length === 1 ? ids[0] : 'ambiguous';
    },
  };
}
