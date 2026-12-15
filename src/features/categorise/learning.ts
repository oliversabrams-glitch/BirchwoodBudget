import type { Db } from '@/lib/db/types';
import { firstMatch, normaliseMerchant, type MatchableRule, type MatchType, type RuleField } from './matcher';
import { assertCategoryTarget, type Rule } from './rules-repo';
import { camelRows } from '@/lib/data/map';
import { LEARNED_PRIORITY } from './seed-rules';

interface TxRow {
  id: string;
  raw_description: string;
  merchant: string | null;
  category_id: string | null;
  subcategory_id: string | null;
}

/** The learned-rule key for a transaction: exact merchant when there is one, else word-match on normalised description. */
export function learnedRuleKey(tx: { rawDescription: string; merchant: string | null }): { pattern: string; matchType: MatchType; field: RuleField } | null {
  const merchant = tx.merchant?.replace(/\s+/g, ' ').trim();
  if (merchant) return { pattern: merchant, matchType: 'exact', field: 'merchant' };
  const pattern = normaliseMerchant(tx.rawDescription);
  if (pattern === '') return null;
  return { pattern, matchType: 'word', field: 'description' };
}

/**
 * Records the user's correction: updates the transaction, writes a category_history row (changed_by 'user') when the
 * category actually changed, creates or updates the learned rule for that merchant (priority above the seeds), and
 * resolves any open review item for the transaction. Returns the learned rule id (null if nothing could be learned).
 */
export async function recordCorrectionWithRule(
  db: Db,
  transactionId: string,
  categoryId: string,
  subcategoryId: string | null,
): Promise<string | null> {
  return db.tx(async (t) => {
    const tx = await t.maybeOne<TxRow>(
      'select id, raw_description, merchant, category_id, subcategory_id from transactions where id = $1', [transactionId],
    );
    if (!tx) throw new Error('Transaction not found');
    await assertCategoryTarget(t, categoryId, subcategoryId);

    const changed = tx.category_id !== categoryId || tx.subcategory_id !== subcategoryId;
    if (changed) {
      await t.query('update transactions set category_id = $2, subcategory_id = $3 where id = $1', [transactionId, categoryId, subcategoryId]);
      await t.query(
        `insert into category_history (transaction_id, from_category_id, from_subcategory_id, to_category_id, to_subcategory_id, changed_by)
         values ($1, $2, $3, $4, $5, 'user')`,
        [transactionId, tx.category_id, tx.subcategory_id, categoryId, subcategoryId],
      );
    }

    let ruleId: string | null = null;
    const key = learnedRuleKey({ rawDescription: tx.raw_description, merchant: tx.merchant });
    if (key) {
      const existing = await t.maybeOne<{ id: string }>(
        `select id from category_rules
          where source = 'learned' and field = $1 and match_type = $2 and upper(pattern) = upper($3)
          order by created_at desc, id limit 1`,
        [key.field, key.matchType, key.pattern],
      );
      if (existing) {
        await t.query('update category_rules set category_id = $2, subcategory_id = $3, active = true where id = $1', [existing.id, categoryId, subcategoryId]);
        ruleId = existing.id;
      } else {
        const r = await t.one<{ id: string }>(
          `insert into category_rules (pattern, match_type, field, category_id, subcategory_id, priority, source)
           values ($1, $2, $3, $4, $5, $6, 'learned') returning id`,
          [key.pattern, key.matchType, key.field, categoryId, subcategoryId, LEARNED_PRIORITY],
        );
        ruleId = r.id;
      }
    }

    await t.query('update review_queue set resolved_at = now() where transaction_id = $1 and resolved_at is null', [transactionId]);
    return ruleId;
  });
}

/** Contract function: same as recordCorrectionWithRule, discarding the rule id. */
export async function recordCorrection(db: Db, transactionId: string, categoryId: string, subcategoryId: string | null): Promise<void> {
  await recordCorrectionWithRule(db, transactionId, categoryId, subcategoryId);
}

/**
 * Re-categorises OTHER uncategorised transactions (staged or posted) that the given rule matches, each with a
 * category_history row (changed_by 'rule', rule_id set), and resolves their open review items. Transactions that
 * already have a category are never touched. Returns the ids changed.
 */
export async function applyRuleToSimilar(db: Db, ruleId: string, opts: { excludeTransactionId?: string } = {}): Promise<string[]> {
  return db.tx(async (t) => {
    const rows = await t.query(
      `select id, pattern, match_type, field, category_id, subcategory_id from category_rules where id = $1 and active`, [ruleId],
    );
    const [rule] = camelRows<MatchableRule & { matchType: MatchType }>(rows);
    if (!rule) throw new Error('Rule not found or inactive');
    const candidates = await t.query<TxRow>(
      `select id, raw_description, merchant, category_id, subcategory_id from transactions
        where category_id is null and ($1::uuid is null or id <> $1) order by posted_on, id`,
      [opts.excludeTransactionId ?? null],
    );
    const changed: string[] = [];
    for (const c of candidates) {
      if (!firstMatch([rule], { description: c.raw_description, merchant: c.merchant })) continue;
      await t.query('update transactions set category_id = $2, subcategory_id = $3 where id = $1', [c.id, rule.categoryId, rule.subcategoryId]);
      await t.query(
        `insert into category_history (transaction_id, from_category_id, from_subcategory_id, to_category_id, to_subcategory_id, changed_by, rule_id)
         values ($1, null, null, $2, $3, 'rule', $4)`,
        [c.id, rule.categoryId, rule.subcategoryId, ruleId],
      );
      await t.query('update review_queue set resolved_at = now() where transaction_id = $1 and resolved_at is null', [c.id]);
      changed.push(c.id);
    }
    return changed;
  });
}

export type { Rule };
