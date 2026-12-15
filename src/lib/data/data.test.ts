import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import type { Db } from '@/lib/db/types';
import { accountLabel, createAccount, getAccount, listAccounts } from './accounts';
import { createCategory, listCategoryTree } from './categories';
import { currentCycle, getCycleStartDay, lastClosedCycle, setCycleStartDay } from './cycle';
import { SETTINGS, SETTING_KEYS, InvalidSettingError, getAllSettings, getSetting, setSetting } from './settings';
import { latestPostedPeriodEnd } from './statements';
import { listTransactions } from './transactions';

let root: TestDb;
let db: Db;
let other: Db;

beforeAll(async () => {
  root = await createTestDb();
  db = asUser(root, await createUser(root));
  other = asUser(root, await createUser(root));
});
afterAll(async () => { await root.pg.close(); });

describe('accounts', () => {
  it('creates, lists and gets accounts; only the last 4 are ever held', async () => {
    const a = await createAccount(db, { name: 'Sample current', institution: 'investec', kind: 'current', maskLast4: '1234' });
    expect(a).toMatchObject({ name: 'Sample current', maskLast4: '1234', currency: 'GBP', archived: false });
    expect(await getAccount(db, a.id)).toEqual(a);
    expect((await listAccounts(db)).map((x) => x.id)).toContain(a.id);
    expect(Object.keys(a).sort()).not.toContain('accountNumber');
    expect(accountLabel(a)).toBe('Sample current ••1234');
  });
  it('rejects a full number instead of truncating it, and states an unknown number as unknown', async () => {
    await expect(createAccount(db, { name: 'x', institution: 'amex', kind: 'credit_card', maskLast4: '1234567890' })).rejects.toThrow(/last 4/);
    const u = await createAccount(db, { name: 'No number', institution: 'other', kind: 'savings' });
    expect(u.maskLast4).toBeNull();
    expect(accountLabel(u)).toBe('No number (number unknown)');
  });
  it('hides archived accounts by default and other users accounts always', async () => {
    const a = await createAccount(db, { name: 'Old', institution: 'other', kind: 'savings', maskLast4: '9999' });
    await db.query('update accounts set archived = true where id = $1', [a.id]);
    expect((await listAccounts(db)).map((x) => x.id)).not.toContain(a.id);
    expect((await listAccounts(db, { includeArchived: true })).map((x) => x.id)).toContain(a.id);
    expect(await getAccount(other, a.id)).toBeNull();
  });
});

describe('categories', () => {
  it('returns a two-level tree ordered by sort_order with buckets', async () => {
    const m = await createCategory(db, { name: 'Tree Mortgage', bucket: 'fixed', sortOrder: 1 });
    const g = await createCategory(db, { name: 'Tree Groceries', bucket: 'flexible', sortOrder: 2 });
    const s1 = await createCategory(db, { name: 'Supermarkets', parentId: g.id, sortOrder: 1 });
    const s2 = await createCategory(db, { name: 'Online', parentId: g.id, sortOrder: 2 });
    expect(s1.bucket).toBe('flexible'); // inherited
    const tree = await listCategoryTree(db);
    const names = tree.map((t) => t.name);
    expect(names.indexOf('Tree Mortgage')).toBeLessThan(names.indexOf('Tree Groceries'));
    const groceries = tree.find((t) => t.id === g.id)!;
    expect(groceries.children.map((c) => c.id)).toEqual([s1.id, s2.id]);
    expect(tree.find((t) => t.id === m.id)!.children).toEqual([]);
    expect(tree.every((t) => t.parentId === null)).toBe(true);
  });
  it('rejects a third level and a top-level category without a bucket', async () => {
    const top = await createCategory(db, { name: 'L1', bucket: 'fixed' });
    const sub = await createCategory(db, { name: 'L2', parentId: top.id });
    await expect(createCategory(db, { name: 'L3', parentId: sub.id })).rejects.toThrow(/two levels/);
    await expect(createCategory(db, { name: 'NoBucket' })).rejects.toThrow(/bucket/);
  });
});

describe('transactions', () => {
  let acctA: string, acctB: string, catFood: string, catFun: string, subCoffee: string, stmt: string, tagId: string;
  beforeAll(async () => {
    acctA = await makeAccount(db, { name: 'TX A', maskLast4: '1111' });
    acctB = await makeAccount(db, { name: 'TX B', institution: 'amex', kind: 'credit_card', maskLast4: '2222' });
    stmt = await makeStatement(db, acctA);
    catFood = await makeCategory(db, { name: 'TX Food' });
    subCoffee = await makeCategory(db, { name: 'TX Coffee', parentId: catFood });
    catFun = await makeCategory(db, { name: 'TX Fun' });
    const mk = (o: Partial<Parameters<typeof makeTransaction>[1]> & { amountPence: number }) =>
      makeTransaction(db, { statementId: stmt, accountId: acctA, ...o });
    const t1 = await mk({ amountPence: -740, postedOn: '2026-11-02', merchant: 'Bean Counter', description: 'BEAN COUNTER LDN', categoryId: catFood, subcategoryId: subCoffee });
    await mk({ amountPence: -4299, postedOn: '2026-11-09', merchant: 'Marketplace', description: 'MARKETPLACE 100%_X', categoryId: catFun });
    await mk({ amountPence: 250000, postedOn: '2026-11-10', merchant: null, description: 'PAYROLL SAMPLE', categoryId: null });
    await makeTransaction(db, { statementId: stmt, accountId: acctB, amountPence: -1000, postedOn: '2026-11-11', merchant: 'Bean Counter', categoryId: catFood });
    await mk({ amountPence: -999, postedOn: '2026-11-12', status: 'staged', merchant: 'Staged Shop' });
    tagId = (await db.one<{ id: string }>("insert into tags (name) values ('tx-tag') returning id")).id;
    await db.query('insert into transaction_tags (transaction_id, tag_id) values ($1, $2)', [t1, tagId]);
  });

  it('defaults to posted rows only, newest first, with the total computed over the same filter', async () => {
    const r = await listTransactions(db, { accountIds: [acctA, acctB] });
    expect(r.count).toBe(4);
    expect(r.rows.map((x) => x.postedOn)).toEqual(['2026-11-11', '2026-11-10', '2026-11-09', '2026-11-02']);
    expect(r.totalPence).toBe(-740 - 4299 + 250000 - 1000);
    expect(r.rows.find((x) => x.merchant === 'Staged Shop')).toBeUndefined();
  });
  it('status staged / any', async () => {
    expect((await listTransactions(db, { status: 'staged' })).rows.map((x) => x.merchant)).toEqual(['Staged Shop']);
    expect((await listTransactions(db, { status: 'any', accountIds: [acctA] })).count).toBe(4);
  });
  it('filters by account, category, sub-category, date range (inclusive) and merchant substring', async () => {
    expect((await listTransactions(db, { accountIds: [acctB] })).totalPence).toBe(-1000);
    expect((await listTransactions(db, { categoryIds: [catFood] })).count).toBe(2);
    expect((await listTransactions(db, { subcategoryIds: [subCoffee] })).totalPence).toBe(-740);
    expect((await listTransactions(db, { from: '2026-11-09', to: '2026-11-10', accountIds: [acctA] })).count).toBe(2);
    expect((await listTransactions(db, { merchantContains: 'bean' })).count).toBe(2);
    expect((await listTransactions(db, { merchantContains: 'PAYROLL' })).count).toBe(1); // falls to description
    expect((await listTransactions(db, { merchantContains: 'nothing-matches' }))).toEqual({ rows: [], totalPence: 0, count: 0 });
  });
  it('treats % and _ in merchant search literally', async () => {
    expect((await listTransactions(db, { merchantContains: '100%_x' })).count).toBe(1);
    expect((await listTransactions(db, { merchantContains: '%' })).count).toBe(1);
    expect((await listTransactions(db, { merchantContains: 'bean_counter' })).count).toBe(0);
  });
  it('filters by tag (any of) and exposes tag ids', async () => {
    const r = await listTransactions(db, { tagIds: [tagId] });
    expect(r.count).toBe(1);
    expect(r.rows[0].tagIds).toEqual([tagId]);
    expect(r.rows[0]).toMatchObject({ categoryName: 'TX Food', subcategoryName: 'TX Coffee', accountName: 'TX A', accountMaskLast4: '1111' });
  });
  it('combines filters with AND', async () => {
    const r = await listTransactions(db, { categoryIds: [catFood], accountIds: [acctB] });
    expect(r.count).toBe(1);
    expect(r.totalPence).toBe(-1000);
  });
  it('pagination limits rows but the total and count cover the whole filter', async () => {
    const r = await listTransactions(db, { accountIds: [acctA], limit: 2, offset: 1 });
    expect(r.rows).toHaveLength(2);
    expect(r.count).toBe(3);
    expect(r.totalPence).toBe(-740 - 4299 + 250000);
  });
  it('never returns another user rows', async () => {
    expect(await listTransactions(other, { status: 'any' })).toEqual({ rows: [], totalPence: 0, count: 0 });
  });
});

describe('cycle start day and current cycle', () => {
  it('defaults to 24 and the latest effective_from wins; history is kept', async () => {
    expect(await getCycleStartDay(db)).toBe(24);
    await setCycleStartDay(db, 15, '2026-01-01');
    await setCycleStartDay(db, 1, '2026-06-01');
    expect(await getCycleStartDay(db)).toBe(1);
    await setCycleStartDay(db, 24, '2026-09-01');
    expect(await getCycleStartDay(db)).toBe(24);
    expect((await db.query('select 1 from cycle_settings')).length).toBe(3);
    await expect(setCycleStartDay(db, 29, '2026-10-01')).rejects.toThrow(RangeError);
  });
  it('currentCycle and lastClosedCycle follow the start day', async () => {
    expect(await currentCycle(db, '2026-12-10')).toMatchObject({ id: '2026-12', start: '2026-11-24', end: '2026-12-23' });
    expect(await lastClosedCycle(db, '2026-12-10')).toMatchObject({ id: '2026-11', start: '2026-10-24', end: '2026-11-23' });
    expect(await currentCycle(db, '2026-12-24')).toMatchObject({ id: '2027-01' });
    expect(await lastClosedCycle(db, '2027-01-05')).toMatchObject({ id: '2026-12', name: 'Dec 2026' });
  });
  it('is per user', async () => {
    expect(await getCycleStartDay(other)).toBe(24);
  });
});

describe('statements helper', () => {
  it('latestPostedPeriodEnd ignores unposted statements and is null when none', async () => {
    expect(await latestPostedPeriodEnd(other)).toBeNull();
    const a = await makeAccount(other);
    await makeStatement(other, a, { periodEnd: '2026-11-23', status: 'posted' });
    await makeStatement(other, a, { periodEnd: '2026-12-23', status: 'reconciled' });
    expect(await latestPostedPeriodEnd(other)).toBe('2026-11-23');
  });
});

describe('settings', () => {
  it('returns the registered defaults when nothing is stored', async () => {
    const fresh = asUser(root, await createUser(root));
    expect(await getAllSettings(fresh)).toEqual({
      cycle_start_day: 24, agent_name: 'Birch', oneoff_warning_lead_cycles: 1, insight_min_annual_pence: 10000,
      insight_overbudget_min_pence: 0, subscription_price_rise_min_pence: 1, flexible_rollover_enabled: true,
    });
    expect(SETTING_KEYS).toHaveLength(7);
  });
  it('round-trips each type and upserts', async () => {
    const u = asUser(root, await createUser(root));
    await setSetting(u, 'agent_name', 'Willow');
    await setSetting(u, 'agent_name', 'Rowan');
    await setSetting(u, 'flexible_rollover_enabled', false);
    await setSetting(u, 'insight_min_annual_pence', 5000);
    await setSetting(u, 'cycle_start_day', 20);
    expect(await getSetting(u, 'agent_name')).toBe('Rowan');
    expect(await getSetting(u, 'flexible_rollover_enabled')).toBe(false);
    expect(await getSetting(u, 'insight_min_annual_pence')).toBe(5000);
    expect(await getSetting(u, 'cycle_start_day')).toBe(20);
    expect((await u.query("select 1 from app_settings where key = 'agent_name'")).length).toBe(1);
  });
  it('rejects invalid values (floats for pence, out-of-range days, empty names, wrong types)', async () => {
    const u = asUser(root, await createUser(root));
    await expect(setSetting(u, 'insight_min_annual_pence', 99.5)).rejects.toThrow(InvalidSettingError);
    await expect(setSetting(u, 'insight_min_annual_pence', -1)).rejects.toThrow(InvalidSettingError);
    await expect(setSetting(u, 'cycle_start_day', 0)).rejects.toThrow(InvalidSettingError);
    await expect(setSetting(u, 'cycle_start_day', 29)).rejects.toThrow(InvalidSettingError);
    await expect(setSetting(u, 'agent_name', '   ')).rejects.toThrow(InvalidSettingError);
    await expect(setSetting(u, 'oneoff_warning_lead_cycles', 13)).rejects.toThrow(InvalidSettingError);
    // @ts-expect-error wrong type on purpose
    await expect(setSetting(u, 'flexible_rollover_enabled', 'yes')).rejects.toThrow(InvalidSettingError);
    expect(await getSetting(u, 'cycle_start_day')).toBe(24);
  });
  it('a corrupt stored value is an error, not a silent default', async () => {
    const u = asUser(root, await createUser(root));
    await u.query("insert into app_settings (key, value) values ('oneoff_warning_lead_cycles', '\"two\"')");
    await expect(getSetting(u, 'oneoff_warning_lead_cycles')).rejects.toThrow(InvalidSettingError);
  });
  it('is per user', async () => {
    const u1 = asUser(root, await createUser(root));
    const u2 = asUser(root, await createUser(root));
    await setSetting(u1, 'agent_name', 'Only mine');
    expect(await getSetting(u2, 'agent_name')).toBe(SETTINGS.agent_name.default);
  });
});
