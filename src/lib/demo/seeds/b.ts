import type { Db } from '@/lib/db/types';
import { demoUuid } from '../seed';

/**
 * Demo seed for the Categorisation lane. SAMPLE DATA ONLY (fictional merchants from the mock-up's sample figures):
 * a few learned rules and extra tag links on existing demo transactions, so the Categories screen is populated.
 */
const LEARNED: { merchant: string; category: string; sub: string }[] = [
  { merchant: 'Corner Pantry', category: 'Groceries', sub: 'Top-up shops' },
  { merchant: 'Wok This Way', category: 'Eating out', sub: 'Takeaway' },
  { merchant: 'Parkwise', category: 'Transport and fuel', sub: 'Parking and taxis' },
  { merchant: 'Giftbox Co', category: 'Shopping', sub: 'Gifts' },
];

/** Existing demo tags (created by the core seed) applied to a few more transactions. */
const TAGGINGS: { tag: string; merchant: string; count: number }[] = [
  { tag: 'family', merchant: 'Primary School Payments', count: 2 },
  { tag: 'treat', merchant: 'Toybox Corner', count: 1 },
];

export async function seed(db: Db, userId: string): Promise<void> {
  const catId = async (name: string, parent: string | null): Promise<string | null> => {
    const r = await db.maybeOne<{ id: string }>(
      parent === null
        ? 'select id from categories where owner_id = $1 and name = $2 and parent_id is null'
        : `select c.id from categories c join categories p on p.id = c.parent_id
            where c.owner_id = $1 and c.name = $2 and p.name = $3`,
      parent === null ? [userId, name] : [userId, name, parent],
    );
    return r?.id ?? null;
  };

  for (const r of LEARNED) {
    const categoryId = await catId(r.category, null);
    const subcategoryId = await catId(r.sub, r.category);
    if (!categoryId) continue; // core seed did not create it: skip rather than guess
    await db.query(
      `insert into category_rules (id, owner_id, pattern, match_type, field, category_id, subcategory_id, priority, source)
       values ($1, $2, $3, 'exact', 'merchant', $4, $5, 100, 'learned')`,
      [demoUuid(`b:rule:${r.merchant}`), userId, r.merchant, categoryId, subcategoryId],
    );
  }

  for (const t of TAGGINGS) {
    const tag = await db.maybeOne<{ id: string }>('select id from tags where owner_id = $1 and name = $2', [userId, t.tag]);
    if (!tag) continue;
    const txs = await db.query<{ id: string }>(
      'select id from transactions where owner_id = $1 and merchant = $2 order by posted_on desc, id limit $3',
      [userId, t.merchant, t.count],
    );
    for (const tx of txs) {
      await db.query(
        `insert into transaction_tags (id, owner_id, transaction_id, tag_id) values ($1, $2, $3, $4)
         on conflict (transaction_id, tag_id) do nothing`,
        [demoUuid(`b:tt:${t.tag}:${tx.id}`), userId, tx.id, tag.id],
      );
    }
  }
}
