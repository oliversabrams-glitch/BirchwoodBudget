import { camelRows } from '@/lib/data/map';
import type { Db } from '@/lib/db/types';
import { applyRuleToSimilar, recordCorrectionWithRule } from './learning';

export interface ReviewItem {
  id: string;
  transactionId: string;
  reason: string;
  suggestedCategoryId: string | null;
  suggestedSubcategoryId: string | null;
  createdAt: string;
  statementId: string;
  accountId: string;
  postedOn: string;
  description: string;
  merchant: string | null;
  amountPence: number;
}

/** Open review items (oldest first), optionally for one statement. */
export async function listReviewQueue(db: Db, opts: { statementId?: string } = {}): Promise<ReviewItem[]> {
  const rows = await db.query(
    `select q.id, q.transaction_id, q.reason, q.suggested_category_id, q.suggested_subcategory_id, q.created_at,
            t.statement_id, t.account_id, t.posted_on, t.raw_description as description, t.merchant, t.amount_pence
       from review_queue q join transactions t on t.id = q.transaction_id
      where q.resolved_at is null and ($1::uuid is null or t.statement_id = $1)
      order by t.posted_on, q.created_at, q.id`,
    [opts.statementId ?? null],
  );
  return camelRows<ReviewItem>(rows);
}

export async function countOpenReview(db: Db): Promise<number> {
  return (await db.one<{ n: number }>('select count(*)::int as n from review_queue where resolved_at is null')).n;
}

/** Puts a transaction in the review queue unless it already has an open item. Returns the item id. */
export async function queueForReview(db: Db, transactionId: string, reason: string): Promise<string> {
  const open = await db.maybeOne<{ id: string }>(
    'select id from review_queue where transaction_id = $1 and resolved_at is null', [transactionId],
  );
  if (open) return open.id;
  return (await db.one<{ id: string }>('insert into review_queue (transaction_id, reason) values ($1, $2) returning id', [transactionId, reason])).id;
}

/**
 * The user picks a category for a queued transaction: same as a correction (history, learned rule, queue resolved).
 * Returns the ids of other transactions re-categorised when `applyToSimilar` is set.
 */
export async function resolveReviewItem(
  db: Db,
  itemId: string,
  choice: { categoryId: string; subcategoryId: string | null; applyToSimilar?: boolean },
): Promise<{ transactionId: string; ruleId: string | null; similarIds: string[] }> {
  return db.tx(async (t) => {
    const item = await t.maybeOne<{ transaction_id: string }>(
      'select transaction_id from review_queue where id = $1 and resolved_at is null', [itemId],
    );
    if (!item) throw new Error('Review item not found or already resolved');
    const ruleId = await recordCorrectionWithRule(t, item.transaction_id, choice.categoryId, choice.subcategoryId);
    const similarIds = choice.applyToSimilar && ruleId ? await applyRuleToSimilar(t, ruleId, { excludeTransactionId: item.transaction_id }) : [];
    return { transactionId: item.transaction_id, ruleId, similarIds };
  });
}
