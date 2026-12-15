import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { csvField, penceToPoundsString, transactionsToCsv } from './csv';
import { queryHref, queryString } from './href';
import { filterQueryString, parseQueryParams } from './params';
import { listTags, runQuery } from './repo';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

describe('queryHref', () => {
  it('builds the documented params and nothing else', () => {
    expect(queryHref()).toBe('/query');
    expect(queryHref({ tx: [U1, U2] })).toBe(`/query?tx=${U1},${U2}`);
    expect(queryHref({ category: U1, subcategory: U2, account: U1, tag: U2, merchant: 'Tesco & Co', from: '2026-01-01', to: '2026-02-01' })).toBe(
      `/query?category=${U1}&subcategory=${U2}&account=${U1}&tag=${U2}&merchant=Tesco%20%26%20Co&from=2026-01-01&to=2026-02-01`,
    );
    expect(queryHref({ cycle: '2026-11' })).toBe('/query?cycle=2026-11');
    expect(queryString({ merchant: '', page: 1 })).toBe('');
    expect(queryString({ page: 3 })).toBe('page=3');
  });
  it('round-trips through the parser', () => {
    const href = queryHref({ category: U1, merchant: 'a,b "c"', from: '2026-01-01' });
    const sp = Object.fromEntries(new URL(href, 'http://x').searchParams.entries());
    const p = parseQueryParams(sp, 24);
    expect(p.filter.categoryIds).toEqual([U1]);
    expect(p.filter.merchantContains).toBe('a,b "c"');
    expect(p.filter.from).toBe('2026-01-01');
  });
});

describe('parseQueryParams', () => {
  it('parses ?tx= into exactly those ids and ignores every other filter', () => {
    const p = parseQueryParams({ tx: `${U1}, ${U2.toUpperCase()},${U1}`, category: U1, merchant: 'x' }, 24);
    expect(p.txIds).toEqual([U1, U2]);
    expect(p.filter).toEqual({ status: 'any' });
    expect(p.problems).toEqual([]);
  });
  it('reports bad tx ids instead of guessing; no valid id selects nothing', () => {
    const p = parseQueryParams({ tx: 'nope' }, 24);
    expect(p.txIds).toEqual([]);
    expect(p.problems.join(' ')).toMatch(/nope/);
    const q = parseQueryParams({ tx: `${U1},zzz` }, 24);
    expect(q.txIds).toEqual([U1]);
    expect(q.problems).toHaveLength(1);
  });
  it('expands ?cycle= to that cycle\'s dates using the start day setting', () => {
    expect(parseQueryParams({ cycle: '2026-11' }, 24).filter).toMatchObject({ from: '2026-10-24', to: '2026-11-23' });
    expect(parseQueryParams({ cycle: '2026-11' }, 1).filter).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(parseQueryParams({ cycle: '2024-03' }, 24).filter).toMatchObject({ from: '2024-02-24', to: '2024-03-23' });
  });
  it('lets explicit from/to override the cycle, and flags an invalid cycle or date', () => {
    const p = parseQueryParams({ cycle: '2026-11', from: '2026-11-01' }, 24);
    expect(p.filter).toMatchObject({ from: '2026-11-01', to: '2026-11-23' });
    const bad = parseQueryParams({ cycle: '2026-13', from: '2026-02-30', to: 'x' }, 24);
    expect(bad.filter.from).toBeUndefined();
    expect(bad.filter.to).toBeUndefined();
    expect(bad.problems).toHaveLength(3);
  });
  it('maps each filter param and drops malformed ids', () => {
    const p = parseQueryParams({ category: U1, subcategory: U2, account: U1, tag: U2, merchant: '  tesco ', page: '3' }, 24);
    expect(p.filter).toMatchObject({ categoryIds: [U1], subcategoryIds: [U2], accountIds: [U1], tagIds: [U2], merchantContains: 'tesco' });
    expect(p.page).toBe(3);
    const bad = parseQueryParams({ category: 'not-an-id', page: '-2' }, 24);
    expect(bad.filter.categoryIds).toBeUndefined();
    expect(bad.problems).toHaveLength(1);
    expect(bad.page).toBe(1);
  });
  it('warns when from is after to', () => {
    expect(parseQueryParams({ from: '2026-05-02', to: '2026-05-01' }, 24).problems).toHaveLength(1);
  });
  it('builds the CSV link query without a page', () => {
    expect(filterQueryString(parseQueryParams({ category: U1, page: '4' }, 24))).toBe(`category=${U1}`);
    expect(filterQueryString(parseQueryParams({ tx: U1 }, 24))).toBe(`tx=${U1}`);
  });
});

describe('csv', () => {
  it('formats pence exactly, including negative, zero and sub-pound values', () => {
    expect(penceToPoundsString(-1230)).toBe('-12.30');
    expect(penceToPoundsString(0)).toBe('0.00');
    expect(penceToPoundsString(5)).toBe('0.05');
    expect(penceToPoundsString(-5)).toBe('-0.05');
    expect(penceToPoundsString(123456789)).toBe('1234567.89');
    expect(() => penceToPoundsString(1.5)).toThrow();
  });
  it('quotes commas, quotes and newlines, and defuses spreadsheet formulas', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
  });
  it('writes one line per row with signed pounds and unknowns shown plainly', () => {
    const csv = transactionsToCsv(
      [
        {
          id: 'a', statementId: 's', accountId: 'x', accountName: 'Sample current', accountMaskLast4: '1234', postedOn: '2026-11-01',
          transactionOn: null, rawDescription: 'CARD, SHOP', merchant: 'Shop', amountPence: -1230, categoryId: null, categoryName: null,
          subcategoryId: null, subcategoryName: null, isTransfer: false, transferPairId: null, status: 'posted', note: null, tagIds: ['t1'],
        },
        {
          id: 'b', statementId: 's', accountId: 'x', accountName: 'Sample current', accountMaskLast4: null, postedOn: '2026-11-02',
          transactionOn: null, rawDescription: 'ZERO', merchant: null, amountPence: 0, categoryId: 'c', categoryName: 'Fun', subcategoryId: 's',
          subcategoryName: 'Games', isTransfer: false, transferPairId: null, status: 'posted', note: null, tagIds: [],
        },
      ],
      new Map([['t1', 'family']]),
    );
    expect(csv).toBe(
      'Date,Description,Merchant,Account,Category,Sub-category,Tags,Status,Amount (GBP)\r\n' +
        '2026-11-01,"CARD, SHOP",Shop,Sample current ••1234,Uncategorised,,family,posted,-12.30\r\n' +
        '2026-11-02,ZERO,,Sample current,Fun,Games,,posted,0.00\r\n',
    );
  });
});

describe('runQuery (ledger filters, total follows)', () => {
  let root: TestDb;
  let db: Db;
  const id: Record<string, string> = {};
  const tx: Record<string, string> = {};

  beforeAll(async () => {
    root = await createTestDb();
    db = asUser(root, await createUser(root));
    id.inv = await makeAccount(db, { name: 'Sample current', maskLast4: '1234' });
    id.amex = await makeAccount(db, { name: 'Sample card', institution: 'amex', kind: 'credit_card', maskLast4: '5678' });
    const s1 = await makeStatement(db, id.inv);
    const s2 = await makeStatement(db, id.amex);
    id.food = await makeCategory(db, { name: 'Food', bucket: 'flexible' });
    id.cafe = await makeCategory(db, { name: 'Cafes', parentId: id.food });
    id.fun = await makeCategory(db, { name: 'Fun', bucket: 'flexible' });
    id.tag = (await db.one<{ id: string }>("insert into tags (name) values ('treat') returning id")).id;
    const mk = (key: string, o: Parameters<typeof makeTransaction>[1]) => makeTransaction(db, o).then((t) => { tx[key] = t; });
    await mk('a', { statementId: s1, accountId: id.inv, amountPence: -1000, postedOn: '2026-11-01', merchant: 'Coffee Hatch', categoryId: id.food, subcategoryId: id.cafe });
    await mk('b', { statementId: s1, accountId: id.inv, amountPence: -2500, postedOn: '2026-11-10', merchant: 'Big Shop', categoryId: id.food });
    await mk('c', { statementId: s2, accountId: id.amex, amountPence: -4000, postedOn: '2026-11-15', merchant: 'Game Store', categoryId: id.fun });
    await mk('d', { statementId: s2, accountId: id.amex, amountPence: 700, postedOn: '2026-11-16', description: 'REFUND 100% OFF_X', merchant: null, categoryId: id.fun });
    await mk('e', { statementId: s2, accountId: id.amex, amountPence: -300, postedOn: '2026-12-01', merchant: 'Coffee Hatch', categoryId: id.food, subcategoryId: id.cafe });
    await mk('staged', { statementId: s2, accountId: id.amex, amountPence: -999, postedOn: '2026-11-20', merchant: 'Pending', status: 'staged' });
    await db.query('insert into transaction_tags (transaction_id, tag_id) values ($1, $2)', [tx.c, id.tag]);
  });
  afterAll(async () => { await root.pg.close(); });

  const run = async (raw: Record<string, string>, extra: { limit?: number; offset?: number } = {}) => {
    const parsed = parseQueryParams(raw, 24);
    return runQuery(db, { filter: parsed.filter, txIds: parsed.txIds, ...extra });
  };
  const keys = (rows: { id: string }[]) => rows.map((r) => Object.entries(tx).find(([, v]) => v === r.id)![0]).sort();

  it('with no filter shows the posted ledger only, total = sum of rows', async () => {
    const r = await run({});
    expect(keys(r.rows)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(r.count).toBe(5);
    expect(r.totalPence).toBe(-1000 - 2500 - 4000 + 700 - 300);
  });

  it('filters by account, category, sub-category, merchant, dates and tag', async () => {
    expect(keys((await run({ account: id.amex })).rows)).toEqual(['c', 'd', 'e']);
    expect(keys((await run({ category: id.food })).rows)).toEqual(['a', 'b', 'e']);
    expect(keys((await run({ subcategory: id.cafe })).rows)).toEqual(['a', 'e']);
    expect(keys((await run({ merchant: 'coffee' })).rows)).toEqual(['a', 'e']);
    expect(keys((await run({ from: '2026-11-10', to: '2026-11-15' })).rows)).toEqual(['b', 'c']);
    expect(keys((await run({ tag: id.tag })).rows)).toEqual(['c']);
  });

  it('treats % and _ in the merchant text literally and also searches the raw description', async () => {
    expect(keys((await run({ merchant: '100%' })).rows)).toEqual(['d']);
    expect(keys((await run({ merchant: 'OFF_X' })).rows)).toEqual(['d']);
    expect((await run({ merchant: '%' })).count).toBe(1);
    expect((await run({ merchant: 'zzz' })).count).toBe(0);
  });

  it('combines filters, and the total always equals the sum of all matching rows, beyond one page', async () => {
    const r = await run({ account: id.amex, category: id.food, from: '2026-11-01', to: '2026-12-31' });
    expect(keys(r.rows)).toEqual(['e']);
    expect(r.totalPence).toBe(-300);
    const all = await run({ cycle: '2026-11' });
    expect(keys(all.rows)).toEqual(['a', 'b', 'c', 'd']);
    const page = await run({ cycle: '2026-11' }, { limit: 2, offset: 0 });
    expect(page.rows).toHaveLength(2);
    expect(page.count).toBe(4);
    expect(page.totalPence).toBe(all.rows.reduce((a, x) => a + x.amountPence, 0));
    const page2 = await run({ cycle: '2026-11' }, { limit: 2, offset: 2 });
    expect([...page.rows, ...page2.rows].map((x) => x.id).sort()).toEqual(all.rows.map((x) => x.id).sort());
  });

  it('?cycle= includes both boundary days', async () => {
    const own = asUser(root, await createUser(root));
    const a = await makeAccount(own);
    const s = await makeStatement(own, a);
    await makeTransaction(own, { statementId: s, accountId: a, amountPence: -100, postedOn: '2026-10-23' });
    await makeTransaction(own, { statementId: s, accountId: a, amountPence: -200, postedOn: '2026-10-24' });
    await makeTransaction(own, { statementId: s, accountId: a, amountPence: -400, postedOn: '2026-11-23' });
    await makeTransaction(own, { statementId: s, accountId: a, amountPence: -800, postedOn: '2026-11-24' });
    const p = parseQueryParams({ cycle: '2026-11' }, 24);
    const r = await runQuery(own, { filter: p.filter, txIds: null });
    expect(r.totalPence).toBe(-600);
    expect(r.count).toBe(2);
  });

  it('?tx= shows exactly those rows, including a staged one, with its own total', async () => {
    const r = await run({ tx: `${tx.a},${tx.staged}` });
    expect(keys(r.rows)).toEqual(['a', 'staged']);
    expect(r.count).toBe(2);
    expect(r.totalPence).toBe(-1999);
    expect((await run({ tx: 'garbage' })).rows).toEqual([]);
    const paged = await run({ tx: `${tx.a},${tx.b},${tx.c}` }, { limit: 1, offset: 1 });
    expect(paged.rows).toHaveLength(1);
    expect(paged.count).toBe(3);
    expect(paged.totalPence).toBe(-7500);
  });

  it('returns row details: account, category > sub, tags', async () => {
    const r = await run({ merchant: 'Game Store' });
    expect(r.rows[0]).toMatchObject({ accountName: 'Sample card', accountMaskLast4: '5678', categoryName: 'Fun', subcategoryName: null, tagIds: [id.tag], amountPence: -4000 });
    expect((await listTags(db)).map((t) => t.name)).toEqual(['treat']);
  });

  it('never returns another user\'s rows, even when asked for them by id', async () => {
    const other = asUser(root, await createUser(root));
    expect((await runQuery(other, { filter: {}, txIds: null })).count).toBe(0);
    const byId = await runQuery(other, { filter: { status: 'any' }, txIds: [tx.a, tx.b] });
    expect(byId).toMatchObject({ rows: [], count: 0, totalPence: 0 });
    expect(await listTags(other)).toEqual([]);
  });
});

describe('recategorise action', () => {
  const CAT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const SUB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const OTHER_SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const calls: unknown[][] = [];
  let failWith: Error | null = null;

  async function load() {
    vi.resetModules();
    calls.length = 0;
    vi.doMock('next/cache', () => ({ revalidatePath: () => undefined }));
    vi.doMock('@/lib/db', () => ({ getDb: async () => ({}) }));
    vi.doMock('@/lib/data/categories', () => ({
      listCategories: async () => [
        { id: CAT, parentId: null, name: 'Food' },
        { id: SUB, parentId: CAT, name: 'Cafes' },
        { id: OTHER_SUB, parentId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Elsewhere' },
      ],
    }));
    vi.doMock('@/features/categorise/api', () => ({
      recordCorrection: async (...a: unknown[]) => { calls.push(a.slice(1)); if (failWith) throw failWith; },
    }));
    return (await import('./actions')).recategorise;
  }

  it('passes a valid category and sub-category to recordCorrection', async () => {
    failWith = null;
    const recategorise = await load();
    expect(await recategorise(U1, CAT, SUB)).toEqual({ ok: true, message: 'Saved.' });
    expect(calls).toEqual([[U1, CAT, SUB]]);
  });
  it('rejects a sub-category from another category and malformed ids without calling the contract', async () => {
    failWith = null;
    const recategorise = await load();
    expect((await recategorise(U1, CAT, OTHER_SUB)).ok).toBe(false);
    expect((await recategorise('x', CAT, null)).ok).toBe(false);
    expect((await recategorise(U1, SUB, null)).ok).toBe(false); // a sub-category is not a category
    expect(calls).toEqual([]);
  });
  it('says plainly when the categorisation contract is not implemented yet', async () => {
    const recategorise = await load();
    const { NotImplemented } = await import('@/lib/types'); // same module instance the action sees
    failWith = new NotImplemented('categorise.recordCorrection');
    expect(await recategorise(U1, CAT, null)).toEqual({ ok: false, message: 'Re-categorising is not available yet.' });
  });
});
