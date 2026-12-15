import { createCategory, type Category } from '@/lib/data/categories';
import { camelRow } from '@/lib/data/map';
import type { Db } from '@/lib/db/types';
import type { Bucket } from '@/lib/types';
import { DEFAULT_CATEGORIES, SEED_PRIORITY_BASE, SEED_RULES } from './seed-rules';

export { listCategories, listCategoryTree, createCategory } from '@/lib/data/categories';
export type { Category, CategoryNode } from '@/lib/data/categories';

const COLS = 'id, name, parent_id, bucket, sort_order, archived';

/** Next sort position among siblings (appends). */
async function nextSort(db: Db, parentId: string | null): Promise<number> {
  const r = await db.one<{ n: number }>(
    'select coalesce(max(sort_order), -1)::int + 1 as n from categories where parent_id is not distinct from $1',
    [parentId],
  );
  return r.n;
}

/** Add a category (top level needs a bucket) or sub-category (inherits the parent's bucket). Appended last. */
export async function addCategory(db: Db, input: { name: string; bucket?: Bucket; parentId?: string | null }): Promise<Category> {
  const name = input.name.trim();
  if (name === '') throw new Error('Category name cannot be empty');
  return createCategory(db, { name, bucket: input.bucket, parentId: input.parentId ?? null, sortOrder: await nextSort(db, input.parentId ?? null) });
}

/** Rename and/or change bucket. Changing a top-level bucket moves its sub-categories with it. */
export async function updateCategory(db: Db, id: string, patch: { name?: string; bucket?: Bucket }): Promise<Category> {
  return db.tx(async (t) => {
    const cur = await t.maybeOne<{ parent_id: string | null }>('select parent_id from categories where id = $1', [id]);
    if (!cur) throw new Error('Category not found');
    if (patch.name !== undefined && patch.name.trim() === '') throw new Error('Category name cannot be empty');
    if (patch.bucket !== undefined && cur.parent_id !== null) throw new Error('A sub-category takes its bucket from its parent');
    const row = await t.one(
      `update categories set name = coalesce($2, name), bucket = coalesce($3, bucket) where id = $1 returning ${COLS}`,
      [id, patch.name?.trim() ?? null, patch.bucket ?? null],
    );
    if (patch.bucket !== undefined) await t.query('update categories set bucket = $2 where parent_id = $1', [id, patch.bucket]);
    return camelRow<Category>(row);
  });
}

/** Archive (never delete). Archiving a category archives its sub-categories; history and transactions are untouched. */
export async function archiveCategory(db: Db, id: string, archived = true): Promise<void> {
  await db.tx(async (t) => {
    const n = await t.query('update categories set archived = $2 where id = $1 returning id', [id, archived]);
    if (n.length === 0) throw new Error('Category not found');
    if (archived) await t.query('update categories set archived = true where parent_id = $1', [id]);
  });
}

/** Move a category one place up or down among its siblings (renumbers the sibling list). */
export async function moveCategory(db: Db, id: string, direction: 'up' | 'down'): Promise<void> {
  await db.tx(async (t) => {
    const me = await t.maybeOne<{ parent_id: string | null }>('select parent_id from categories where id = $1', [id]);
    if (!me) throw new Error('Category not found');
    const sibs = await t.query<{ id: string }>(
      'select id from categories where parent_id is not distinct from $1 order by sort_order, name, id',
      [me.parent_id],
    );
    const ids = sibs.map((s) => s.id);
    const i = ids.indexOf(id);
    const j = direction === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    for (let k = 0; k < ids.length; k++) await t.query('update categories set sort_order = $2 where id = $1', [ids[k], k]);
  });
}

/**
 * Idempotent. Only for a user with NO categories at all (archived ones count): creates the default categories
 * and the seed rules (source 'seed'). Returns true when it created them. Never invents sub-categories.
 */
export async function ensureDefaults(db: Db): Promise<boolean> {
  return db.tx(async (t) => {
    const existing = await t.one<{ n: number }>('select count(*)::int as n from categories');
    if (existing.n > 0) return false;
    const ids = new Map<string, string>();
    for (let i = 0; i < DEFAULT_CATEGORIES.length; i++) {
      const c = DEFAULT_CATEGORIES[i];
      const r = await t.one<{ id: string }>(
        'insert into categories (name, bucket, sort_order) values ($1, $2, $3) returning id',
        [c.name, c.bucket, i],
      );
      ids.set(c.name, r.id);
    }
    let n = 0;
    for (const group of SEED_RULES) {
      const categoryId = ids.get(group.category);
      if (!categoryId) throw new Error(`Seed rule targets unknown category ${group.category}`);
      for (const keyword of group.keywords) {
        await t.query(
          `insert into category_rules (pattern, match_type, field, category_id, priority, source)
           values ($1, 'word', 'description', $2, $3, 'seed')`,
          [keyword, categoryId, SEED_PRIORITY_BASE + n * 10],
        );
        n++;
      }
    }
    return true;
  });
}

