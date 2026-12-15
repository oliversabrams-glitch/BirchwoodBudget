import { camelRow, camelRows } from '@/lib/data/map';
import type { Db } from '@/lib/db/types';
import { firstMatch, validatePattern, type MatchInput, type MatchType, type RuleField } from './matcher';
import { AGENT_PRIORITY, LEARNED_PRIORITY } from './seed-rules';

export type RuleSource = 'seed' | 'learned' | 'agent';

export interface Rule {
  id: string;
  pattern: string;
  matchType: MatchType;
  field: RuleField;
  categoryId: string;
  subcategoryId: string | null;
  priority: number;
  source: RuleSource;
  active: boolean;
  createdAt: string;
}

export interface RuleView extends Rule {
  categoryName: string;
  subcategoryName: string | null;
}

const COLS = 'r.id, r.pattern, r.match_type, r.field, r.category_id, r.subcategory_id, r.priority, r.source, r.active, r.created_at';
/** Deterministic order: priority, then newest first, then id. */
const ORDER = 'order by r.priority, r.created_at desc, r.id';

/** All rules (for the screen), in evaluation order, with category names. */
export async function listRules(db: Db): Promise<RuleView[]> {
  const rows = await db.query(
    `select ${COLS}, c.name as category_name, s.name as subcategory_name
       from category_rules r
       join categories c on c.id = r.category_id
       left join categories s on s.id = r.subcategory_id
      ${ORDER}`,
  );
  return camelRows<RuleView>(rows);
}

/** Rules that can currently fire: active, and pointing at a non-archived category. */
export async function listActiveRules(db: Db): Promise<Rule[]> {
  const rows = await db.query(
    `select ${COLS}
       from category_rules r
       join categories c on c.id = r.category_id and not c.archived
       left join categories s on s.id = r.subcategory_id
      where r.active and (s.id is null or not s.archived)
      ${ORDER}`,
  );
  return camelRows<Rule>(rows);
}

/** Pure-DB evaluation: the first matching rule per item, or null (never a fallback category). */
export async function matchItems(db: Db, items: MatchInput[]): Promise<(Rule | null)[]> {
  const rules = await listActiveRules(db);
  return items.map((i) => firstMatch(rules, i));
}

async function assertTarget(db: Db, categoryId: string, subcategoryId: string | null): Promise<void> {
  const c = await db.maybeOne<{ parent_id: string | null; archived: boolean }>(
    'select parent_id, archived from categories where id = $1', [categoryId],
  );
  if (!c) throw new Error('Category not found');
  if (c.parent_id !== null) throw new Error('A rule must target a top-level category (choose the sub-category separately)');
  if (c.archived) throw new Error('Category is archived');
  if (subcategoryId) {
    const s = await db.maybeOne<{ parent_id: string | null; archived: boolean }>(
      'select parent_id, archived from categories where id = $1', [subcategoryId],
    );
    if (!s) throw new Error('Sub-category not found');
    if (s.parent_id !== categoryId) throw new Error('Sub-category does not belong to that category');
    if (s.archived) throw new Error('Sub-category is archived');
  }
}

export { assertTarget as assertCategoryTarget };

export interface NewRule {
  pattern: string;
  matchType: MatchType;
  field?: RuleField;
  categoryId: string;
  subcategoryId?: string | null;
  priority?: number;
  source?: RuleSource;
}

export async function createRule(db: Db, input: NewRule): Promise<Rule> {
  const err = validatePattern(input.pattern, input.matchType);
  if (err) throw new Error(err);
  const source = input.source ?? 'learned';
  await assertTarget(db, input.categoryId, input.subcategoryId ?? null);
  const row = await db.one(
    `insert into category_rules as r (pattern, match_type, field, category_id, subcategory_id, priority, source)
     values ($1, $2, $3, $4, $5, $6, $7) returning ${COLS.replaceAll('r.', '')}`,
    [
      input.pattern.trim(), input.matchType, input.field ?? 'description', input.categoryId, input.subcategoryId ?? null,
      input.priority ?? (source === 'agent' ? AGENT_PRIORITY : LEARNED_PRIORITY), source,
    ],
  );
  return camelRow<Rule>(row);
}

export async function updateRule(
  db: Db,
  id: string,
  patch: { pattern?: string; matchType?: MatchType; field?: RuleField; categoryId?: string; subcategoryId?: string | null },
): Promise<Rule> {
  return db.tx(async (t) => {
    const cur = await t.maybeOne<{ pattern: string; match_type: MatchType; category_id: string; subcategory_id: string | null }>(
      'select pattern, match_type, category_id, subcategory_id from category_rules where id = $1', [id],
    );
    if (!cur) throw new Error('Rule not found');
    const pattern = patch.pattern ?? cur.pattern;
    const matchType = patch.matchType ?? cur.match_type;
    const err = validatePattern(pattern, matchType);
    if (err) throw new Error(err);
    const categoryId = patch.categoryId ?? cur.category_id;
    const subcategoryId = patch.subcategoryId !== undefined ? patch.subcategoryId : patch.categoryId ? null : cur.subcategory_id;
    await assertTarget(t, categoryId, subcategoryId);
    const row = await t.one(
      `update category_rules as r set pattern = $2, match_type = $3, field = coalesce($4, field), category_id = $5, subcategory_id = $6
       where id = $1 returning ${COLS.replaceAll('r.', '')}`,
      [id, pattern.trim(), matchType, patch.field ?? null, categoryId, subcategoryId],
    );
    return camelRow<Rule>(row);
  });
}

export async function setRuleActive(db: Db, id: string, active: boolean): Promise<void> {
  const r = await db.query('update category_rules set active = $2 where id = $1 returning id', [id, active]);
  if (r.length === 0) throw new Error('Rule not found');
}

/**
 * Move a rule one place earlier or later in evaluation order. Renumbers every rule 100, 110, 120... in the new
 * order (so the order is unambiguous); learned rules created afterwards at priority 100 still sort first.
 */
export async function moveRule(db: Db, id: string, direction: 'up' | 'down'): Promise<void> {
  await db.tx(async (t) => {
    const rows = await t.query<{ id: string }>(`select r.id from category_rules r ${ORDER}`);
    const ids = rows.map((r) => r.id);
    const i = ids.indexOf(id);
    if (i < 0) throw new Error('Rule not found');
    const j = direction === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    for (let k = 0; k < ids.length; k++) await t.query('update category_rules set priority = $2 where id = $1', [ids[k], 100 + k * 10]);
  });
}
