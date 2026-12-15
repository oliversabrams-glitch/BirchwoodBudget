import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import {
  addCategory, applyApprovedRuleProposal, applyRuleToSimilar, archiveCategory, countOpenReview, createRule, createTag, deleteTag,
  ensureDefaults, listCategoryTree, listReviewQueue, listRules, listTags, listTagsForTransaction, moveCategory, moveRule, proposeRule,
  queueForReview, recordCorrection, resolveReviewItem, setRuleActive, suggestCategories, tagTransaction, untagTransaction, updateCategory,
} from './api';
import { SEED_RULES } from './seed-rules';

let root: TestDb;
beforeAll(async () => { root = await createTestDb(); });
afterAll(async () => { await root.pg.close(); });

async function freshUser(): Promise<Db> {
  return asUser(root, await createUser(root));
}

async function ctx(db: Db) {
  const accountId = await makeAccount(db);
  const statementId = await makeStatement(db, accountId);
  const tx = (description: string, o: { merchant?: string | null; categoryId?: string | null; status?: 'staged' | 'posted' } = {}) =>
    makeTransaction(db, { statementId, accountId, amountPence: -1000, description, merchant: o.merchant ?? null, categoryId: o.categoryId ?? null, status: o.status ?? 'staged' });
  return { tx };
}

const catId = async (db: Db, name: string) => (await db.one<{ id: string }>('select id from categories where name = $1 and parent_id is null', [name])).id;

describe('defaults', () => {
  it('creates the default categories, buckets and seed rules once (idempotent)', async () => {
    const db = await freshUser();
    expect(await ensureDefaults(db)).toBe(true);
    expect(await ensureDefaults(db)).toBe(false);
    const tree = await listCategoryTree(db);
    expect(tree).toHaveLength(23);
    expect(tree.every((c) => c.children.length === 0)).toBe(true);
    const bucket = (n: string) => tree.find((c) => c.name === n)?.bucket;
    expect([bucket('Mortgage'), bucket('Holiday'), bucket('Groceries'), bucket('Salary'), bucket('Transfers')]).toEqual(['fixed', 'non_monthly', 'flexible', 'income', 'transfer']);
    const rules = await listRules(db);
    expect(rules).toHaveLength(SEED_RULES.reduce((n, g) => n + g.keywords.length, 0));
    expect(rules.every((r) => r.source === 'seed' && r.matchType === 'word')).toBe(true);
    expect(rules[0]).toMatchObject({ pattern: 'PAYROLL', categoryName: 'Income' });
  });
  it('does nothing for a user who already has categories', async () => {
    const db = await freshUser();
    await makeCategory(db, { name: 'Mine' });
    expect(await ensureDefaults(db)).toBe(false);
    expect((await listCategoryTree(db)).map((c) => c.name)).toEqual(['Mine']);
    expect(await listRules(db)).toHaveLength(0);
  });
});

describe('categories', () => {
  it('limits to two levels, inherits bucket, moves bucket with parent, archives instead of deleting, reorders', async () => {
    const db = await freshUser();
    const parent = await addCategory(db, { name: 'Food', bucket: 'flexible' });
    const sub = await addCategory(db, { name: 'Cafes', parentId: parent.id });
    expect(sub.bucket).toBe('flexible');
    await expect(addCategory(db, { name: 'Too deep', parentId: sub.id })).rejects.toThrow(/two levels/);
    await expect(addCategory(db, { name: 'Needs bucket' })).rejects.toThrow(/bucket/);
    await expect(updateCategory(db, sub.id, { bucket: 'fixed' })).rejects.toThrow(/parent/);
    await updateCategory(db, parent.id, { bucket: 'fixed', name: 'Food and drink' });
    let tree = await listCategoryTree(db);
    expect(tree[0]).toMatchObject({ name: 'Food and drink', bucket: 'fixed' });
    expect(tree[0].children[0].bucket).toBe('fixed');

    const second = await addCategory(db, { name: 'Zed', bucket: 'flexible' });
    await moveCategory(db, second.id, 'up');
    expect((await listCategoryTree(db)).map((c) => c.name)).toEqual(['Zed', 'Food and drink']);

    await archiveCategory(db, parent.id);
    tree = await listCategoryTree(db);
    expect(tree.map((c) => c.name)).toEqual(['Zed']);
    const all = await listCategoryTree(db, { includeArchived: true });
    expect(all.find((c) => c.id === parent.id)?.children[0].archived).toBe(true);
  });
});

describe('suggestCategories', () => {
  it('matches seed rules, returns null (never Other) when nothing matches, and respects word boundaries', async () => {
    const db = await freshUser();
    const out = await suggestCategories(db, [
      { description: 'TESCO STORES 1234', merchant: null },
      { description: 'MYSTERY SHOP LTD', merchant: null },
      { description: 'DD PLATFORM CHARGE', merchant: null },
      { description: 'HMRC TAXATION', merchant: null },
      { description: 'DD ORM', merchant: null },
    ]);
    const groceries = await catId(db, 'Groceries');
    expect(out[0]).toMatchObject({ categoryId: groceries });
    expect(out[0].ruleId).not.toBeNull();
    expect(out[1]).toEqual({ categoryId: null, subcategoryId: null, ruleId: null });
    expect(out[2].categoryId).toBeNull();
    expect(out[3].categoryId).toBeNull();
    expect(out[4].categoryId).toBe(await catId(db, 'Mortgage'));
  });
  it('earlier seed rule wins on overlap (priority = listed order)', async () => {
    const db = await freshUser();
    const [r] = await suggestCategories(db, [{ description: 'PAYROLL NANNY', merchant: null }]);
    expect(r.categoryId).toBe(await catId(db, 'Income'));
  });
  it('skips inactive rules and rules pointing at archived categories', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const tesco = (await listRules(db)).find((r) => r.pattern === 'TESCO')!;
    await setRuleActive(db, tesco.id, false);
    expect((await suggestCategories(db, [{ description: 'TESCO', merchant: null }]))[0].categoryId).toBeNull();
    await archiveCategory(db, await catId(db, 'Dining'));
    expect((await suggestCategories(db, [{ description: 'DELIVEROO', merchant: null }]))[0].categoryId).toBeNull();
  });
  it('a user rule can outrank, and rule order can be changed with moveRule', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const shopping = await catId(db, 'Shopping');
    await createRule(db, { pattern: 'TESCO', matchType: 'word', categoryId: shopping });
    expect((await suggestCategories(db, [{ description: 'TESCO', merchant: null }]))[0].categoryId).toBe(shopping);
    const rules = await listRules(db);
    expect(rules[0].pattern).toBe('TESCO');
    await moveRule(db, rules[0].id, 'down');
    const after = await listRules(db);
    expect(after[1].pattern).toBe('TESCO');
    expect(after[0].pattern).toBe('PAYROLL');
    await moveRule(db, after[0].id, 'up'); // already first: no-op
    expect((await listRules(db))[0].pattern).toBe('PAYROLL');
  });
});

describe('learning', () => {
  it('a correction updates the tx, writes history, learns an exact-merchant rule above seeds and resolves the queue', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const { tx } = await ctx(db);
    const t1 = await tx('TESCO EXPRESS', { merchant: 'Corner Pantry' });
    await queueForReview(db, t1, 'unmatched');
    expect(await countOpenReview(db)).toBe(1);
    const dining = await catId(db, 'Dining');
    const sub = await addCategory(db, { name: 'Takeaway', parentId: dining });
    await recordCorrection(db, t1, dining, sub.id);

    const row = await db.one<{ category_id: string; subcategory_id: string }>('select category_id, subcategory_id from transactions where id = $1', [t1]);
    expect(row).toEqual({ category_id: dining, subcategory_id: sub.id });
    const hist = await db.query('select changed_by, from_category_id, to_category_id, to_subcategory_id from category_history where transaction_id = $1', [t1]);
    expect(hist).toEqual([{ changed_by: 'user', from_category_id: null, to_category_id: dining, to_subcategory_id: sub.id }]);
    expect(await countOpenReview(db)).toBe(0);
    expect(await listReviewQueue(db)).toEqual([]);

    const learned = (await listRules(db)).find((r) => r.source === 'learned')!;
    expect(learned).toMatchObject({ pattern: 'Corner Pantry', matchType: 'exact', field: 'merchant', categoryId: dining, subcategoryId: sub.id });
    const seedPri = Math.min(...(await listRules(db)).filter((r) => r.source === 'seed').map((r) => r.priority));
    expect(learned.priority).toBeLessThan(seedPri);

    // Learned beats seed: the description says TESCO (Groceries seed) but the merchant rule wins.
    const [s] = await suggestCategories(db, [{ description: 'TESCO EXPRESS', merchant: 'corner pantry' }]);
    expect(s).toMatchObject({ categoryId: dining, subcategoryId: sub.id, ruleId: learned.id });
  });

  it('without a merchant it learns a word rule on the normalised description; a second correction updates, not duplicates', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const { tx } = await ctx(db);
    const a = await tx('CARD PAYMENT TO THE COFFEE HATCH ON 12 NOV');
    const dining = await catId(db, 'Dining');
    const other = await catId(db, 'Other');
    await recordCorrection(db, a, dining, null);
    let learned = (await listRules(db)).filter((r) => r.source === 'learned');
    expect(learned).toHaveLength(1);
    expect(learned[0]).toMatchObject({ pattern: 'THE COFFEE HATCH', matchType: 'word', field: 'description' });
    const b = await tx('THE COFFEE HATCH 14/11');
    await recordCorrection(db, b, other, null);
    learned = (await listRules(db)).filter((r) => r.source === 'learned');
    expect(learned).toHaveLength(1);
    expect(learned[0].categoryId).toBe(other);
  });

  it('records history only when the category changes, and rejects bad targets', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const { tx } = await ctx(db);
    const dining = await catId(db, 'Dining');
    const t = await tx('X SHOP', { categoryId: dining });
    await recordCorrection(db, t, dining, null);
    expect(await db.query('select 1 from category_history where transaction_id = $1', [t])).toHaveLength(0);
    const groceries = await catId(db, 'Groceries');
    const wrongSub = await addCategory(db, { name: 'Cafes', parentId: dining });
    await expect(recordCorrection(db, t, groceries, wrongSub.id)).rejects.toThrow(/does not belong/);
    await expect(recordCorrection(db, '00000000-0000-0000-0000-000000000000', dining, null)).rejects.toThrow(/not found/);
  });

  it('applyRuleToSimilar re-categorises only uncategorised matches, with rule history, and resolves their queue items', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const { tx } = await ctx(db);
    const groceries = await catId(db, 'Groceries');
    const dining = await catId(db, 'Dining');
    const first = await tx('BAKERY ONE', { merchant: 'Daily Basket' });
    const sameStaged = await tx('BAKERY TWO', { merchant: 'Daily Basket', status: 'staged' });
    const samePosted = await tx('BAKERY THREE', { merchant: 'DAILY BASKET', status: 'posted' });
    const alreadySet = await tx('BAKERY FOUR', { merchant: 'Daily Basket', categoryId: groceries });
    const different = await tx('BAKERY FIVE', { merchant: 'Other Shop' });
    await queueForReview(db, sameStaged, 'unmatched');

    await recordCorrection(db, first, dining, null);
    const rule = (await listRules(db)).find((r) => r.source === 'learned')!;
    const changed = await applyRuleToSimilar(db, rule.id, { excludeTransactionId: first });
    expect(changed.sort()).toEqual([sameStaged, samePosted].sort());
    const cats = await db.query<{ id: string; category_id: string | null }>('select id, category_id from transactions where id = any($1::uuid[])', [[alreadySet, different, sameStaged, samePosted]]);
    const byId = Object.fromEntries(cats.map((c) => [c.id, c.category_id]));
    expect(byId[alreadySet]).toBe(groceries);
    expect(byId[different]).toBeNull();
    expect(byId[sameStaged]).toBe(dining);
    const hist = await db.query<{ changed_by: string; rule_id: string }>('select changed_by, rule_id from category_history where transaction_id = $1', [samePosted]);
    expect(hist).toEqual([{ changed_by: 'rule', rule_id: rule.id }]);
    expect(await countOpenReview(db)).toBe(0);
  });

  it('resolveReviewItem corrects, learns and optionally applies to similar; a resolved item cannot be resolved twice', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const { tx } = await ctx(db);
    const a = await tx('UNKNOWN CAFE', { merchant: 'Cafe Nine' });
    const b = await tx('UNKNOWN CAFE 2', { merchant: 'Cafe Nine' });
    const itemId = await queueForReview(db, a, 'unmatched');
    expect(await queueForReview(db, a, 'again')).toBe(itemId);
    const dining = await catId(db, 'Dining');
    const out = await resolveReviewItem(db, itemId, { categoryId: dining, subcategoryId: null, applyToSimilar: true });
    expect(out.similarIds).toEqual([b]);
    await expect(resolveReviewItem(db, itemId, { categoryId: dining, subcategoryId: null })).rejects.toThrow(/already resolved/);
  });

  it('listReviewQueue filters by statement', async () => {
    const db = await freshUser();
    const acct = await makeAccount(db);
    const s1 = await makeStatement(db, acct);
    const s2 = await makeStatement(db, acct);
    const t1 = await makeTransaction(db, { statementId: s1, accountId: acct, amountPence: -100 });
    const t2 = await makeTransaction(db, { statementId: s2, accountId: acct, amountPence: -200 });
    await queueForReview(db, t1, 'unmatched');
    await queueForReview(db, t2, 'unmatched');
    expect(await listReviewQueue(db)).toHaveLength(2);
    const only = await listReviewQueue(db, { statementId: s2 });
    expect(only.map((i) => i.transactionId)).toEqual([t2]);
    expect(only[0].amountPence).toBe(-200);
  });
});

describe('tags', () => {
  it('CRUD, tag/untag across categories, idempotent, delete clears links only', async () => {
    const db = await freshUser();
    const { tx } = await ctx(db);
    const c1 = await makeCategory(db);
    const c2 = await makeCategory(db);
    const t1 = await tx('A', { categoryId: c1 });
    const t2 = await tx('B', { categoryId: c2 });
    const tag = await createTag(db, { name: ' holiday ', colour: '#112233' });
    expect(tag.name).toBe('holiday');
    await expect(createTag(db, { name: 'holiday' })).rejects.toThrow();
    await expect(createTag(db, { name: 'x', colour: 'red' })).rejects.toThrow(/Colour/);
    await expect(createTag(db, { name: '  ' })).rejects.toThrow(/empty/);
    await tagTransaction(db, t1, tag.id);
    await tagTransaction(db, t1, tag.id);
    await tagTransaction(db, t2, tag.id);
    expect((await listTags(db))[0]).toMatchObject({ name: 'holiday', uses: 2 });
    await untagTransaction(db, t1, tag.id);
    expect(await listTagsForTransaction(db, t1)).toEqual([]);
    expect((await listTagsForTransaction(db, t2)).map((t) => t.name)).toEqual(['holiday']);
    await deleteTag(db, tag.id);
    expect(await listTags(db)).toEqual([]);
    expect(await db.one<{ n: number }>('select count(*)::int as n from transactions')).toEqual({ n: 2 });
  });
});

describe('agent rule proposals', () => {
  it('a pending proposal is never applied; an approved one creates an agent rule once', async () => {
    const db = await freshUser();
    await ensureDefaults(db);
    const dining = await catId(db, 'Dining');
    const id = await proposeRule(db, { pattern: 'BAGEL BAR', categoryId: dining, rationale: 'seen 4 times', evidence: { transactionIds: ['a', 'b'] } });
    const p = await db.one<{ kind: string; status: string }>('select kind, status from agent_proposals where id = $1', [id]);
    expect(p).toEqual({ kind: 'category_rule', status: 'pending' });
    const before = (await listRules(db)).length;
    await expect(applyApprovedRuleProposal(db, id)).rejects.toThrow(/pending/);
    expect((await listRules(db)).length).toBe(before);

    await db.query("update agent_proposals set status = 'rejected' where id = $1", [id]);
    await expect(applyApprovedRuleProposal(db, id)).rejects.toThrow(/rejected/);

    await db.query("update agent_proposals set status = 'approved' where id = $1", [id]);
    const rule = await applyApprovedRuleProposal(db, id);
    expect(rule).toMatchObject({ pattern: 'BAGEL BAR', source: 'agent', categoryId: dining, matchType: 'word' });
    expect((await db.one<{ status: string }>('select status from agent_proposals where id = $1', [id])).status).toBe('applied');
    await expect(applyApprovedRuleProposal(db, id)).rejects.toThrow(/applied/);
    expect((await listRules(db)).length).toBe(before + 1);
  });
  it('rejects an invalid proposal up front', async () => {
    const db = await freshUser();
    const c = await makeCategory(db);
    await expect(proposeRule(db, { pattern: '(', matchType: 'regex', categoryId: c, evidence: {} })).rejects.toThrow();
    await expect(proposeRule(db, { pattern: 'X', categoryId: '00000000-0000-0000-0000-000000000000', evidence: {} })).rejects.toThrow(/not found/);
  });
});

describe('row level security (another user sees and changes nothing)', () => {
  it('isolates categories, rules, history, review queue, tags and proposals', async () => {
    const alice = await freshUser();
    const bob = await freshUser();
    await ensureDefaults(alice);
    const { tx } = await ctx(alice);
    const t = await tx('TESCO', { merchant: 'Corner Pantry' });
    await queueForReview(alice, t, 'unmatched');
    const dining = await catId(alice, 'Dining');
    await recordCorrection(alice, t, dining, null);
    const open = await tx('OTHER');
    await queueForReview(alice, open, 'unmatched');
    const tag = await createTag(alice, { name: 'secret' });
    await tagTransaction(alice, t, tag.id);
    const pid = await proposeRule(alice, { pattern: 'X', categoryId: dining, evidence: {} });

    expect(await listCategoryTree(bob)).toEqual([]);
    expect(await listRules(bob)).toEqual([]);
    expect(await listReviewQueue(bob)).toEqual([]);
    expect(await listTags(bob)).toEqual([]);
    for (const table of ['category_history', 'agent_proposals', 'transaction_tags', 'review_queue', 'category_rules']) {
      expect(await bob.query(`select 1 from ${table}`)).toEqual([]);
    }
    // Bob cannot change or apply Alice's data, and his own defaults are separate.
    await expect(applyApprovedRuleProposal(bob, pid)).rejects.toThrow(/not found/);
    await expect(archiveCategory(bob, dining)).rejects.toThrow(/not found/);
    await expect(recordCorrection(bob, t, dining, null)).rejects.toThrow(/not found/);
    expect(await ensureDefaults(bob)).toBe(true);
    expect((await listCategoryTree(alice)).length).toBe(23);
  });
});
