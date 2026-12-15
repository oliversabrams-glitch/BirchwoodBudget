import { beforeAll, describe, expect, it } from 'vitest';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import type { Bucket } from '@/lib/types';
import { actualsOfTransactions, fetchActuals, firstPostedDate, type ActualTxn } from './actuals';

describe('actualsOfTransactions (reference definition)', () => {
  const buckets: Record<string, Bucket> = { groc: 'flexible', rent: 'fixed', pay: 'income', xfer: 'transfer' };
  const bucketOf = (id: string) => buckets[id] ?? null;
  const t = (categoryId: string | null, amountPence: number, o: Partial<ActualTxn> = {}): ActualTxn => ({ status: 'posted', isTransfer: false, amountPence, categoryId, ...o });

  it('counts money out, nets refunds, and excludes transfers, income, staged', () => {
    const a = actualsOfTransactions([
      t('groc', -5000), t('groc', -2500), t('groc', 1000), // refund nets
      t('rent', -90000),
      t('pay', 300000), t('xfer', -40000),
      t('groc', -9999, { isTransfer: true }), // transfer flag wins over category
      t('groc', -7777, { status: 'staged' }),
    ], bucketOf);
    expect(a.byCategory.get('groc')).toBe(6500);
    expect(a.byCategory.get('rent')).toBe(90000);
    expect(a.byCategory.has('pay')).toBe(false);
    expect(a.byCategory.has('xfer')).toBe(false);
    expect(a.uncategorisedPence).toBe(0);
  });

  it('counts uncategorised money out only, separately', () => {
    const a = actualsOfTransactions([t(null, -1234), t(null, -66), t(null, 5000)], bucketOf);
    expect(a.uncategorisedPence).toBe(1300);
    expect(a.uncategorisedCount).toBe(2);
    expect(a.byCategory.size).toBe(0);
  });
});

describe('fetchActuals (SQL) agrees with the reference definition', () => {
  let root: TestDb;
  beforeAll(async () => { root = await createTestDb(); });

  it('on a mixed dataset incl. sub-categories, refunds, transfers, income, uncategorised, other users and date edges', async () => {
    const uid = await createUser(root);
    const other = await createUser(root);
    const db = asUser(root, uid);
    const acct = await makeAccount(db);
    const st = await makeStatement(db, acct);
    const groc = await makeCategory(db, { name: 'Groceries', bucket: 'flexible' });
    const sup = await makeCategory(db, { name: 'Supermarkets', parentId: groc });
    const rent = await makeCategory(db, { name: 'Rent', bucket: 'fixed' });
    const pay = await makeCategory(db, { name: 'Pay', bucket: 'income' });
    const xf = await makeCategory(db, { name: 'Transfers', bucket: 'transfer' });
        const rows: { cat: string | null; sub?: string; amt: number; on: string; transfer?: boolean; status?: 'staged' | 'posted' }[] = [
      { cat: groc, sub: sup, amt: -5000, on: '2026-11-01' },
      { cat: groc, amt: -2500, on: '2026-11-02' },
      { cat: groc, amt: 1000, on: '2026-11-03' },
      { cat: rent, amt: -90000, on: '2026-10-24' }, // first day of cycle
      { cat: rent, amt: -1, on: '2026-11-23' }, // last day
      { cat: rent, amt: -999, on: '2026-11-24' }, // next cycle
      { cat: rent, amt: -999, on: '2026-10-23' }, // previous cycle
      { cat: pay, amt: 300000, on: '2026-11-04' },
      { cat: xf, amt: -40000, on: '2026-11-05' },
      { cat: groc, amt: -9999, on: '2026-11-06', transfer: true },
      { cat: groc, amt: -7777, on: '2026-11-07', status: 'staged' },
      { cat: null, amt: -1234, on: '2026-11-08' },
      { cat: null, amt: 800, on: '2026-11-09' },
    ];
    for (const r of rows) await makeTransaction(db, { statementId: st, accountId: acct, categoryId: r.cat, subcategoryId: r.sub ?? null, amountPence: r.amt, postedOn: r.on, isTransfer: r.transfer, status: r.status });
    // another user's data in range must not leak (RLS)
    const oacct = await makeAccount(root, { ownerId: other });
    const ost = await makeStatement(root, oacct, { ownerId: other });
    await makeTransaction(root, { statementId: ost, accountId: oacct, amountPence: -55555, postedOn: '2026-11-01', ownerId: other });

    const sql = await fetchActuals(db, '2026-10-24', '2026-11-23');
    const inRange = rows.filter((r) => r.on >= '2026-10-24' && r.on <= '2026-11-23');
    const bucketOf = (id: string): Bucket | null => ({ [groc]: 'flexible', [rent]: 'fixed', [pay]: 'income', [xf]: 'transfer' } as Record<string, Bucket>)[id] ?? null;
    const ref = actualsOfTransactions(
      inRange.map((r) => ({ status: r.status ?? 'posted', isTransfer: r.transfer ?? false, amountPence: r.amt, categoryId: r.cat })),
      bucketOf,
    );
    expect(Object.fromEntries(sql.byCategory)).toEqual(Object.fromEntries(ref.byCategory));
    expect(sql.uncategorisedPence).toBe(ref.uncategorisedPence);
    expect(sql.uncategorisedCount).toBe(ref.uncategorisedCount);
    // and the concrete expected figures
    expect(sql.byCategory.get(groc)).toBe(6500); // sub-category rolled into parent, refund netted
    expect(sql.byCategory.get(rent)).toBe(90001);
    expect(sql.uncategorisedPence).toBe(1234);
    expect(sql.uncategorisedCount).toBe(1);
  });

  it('firstPostedDate ignores staged rows and transfers; null when empty', async () => {
    const uid = await createUser(root);
    const db = asUser(root, uid);
    expect(await firstPostedDate(db)).toBeNull();
    const acct = await makeAccount(db);
    const st = await makeStatement(db, acct);
    await makeTransaction(db, { statementId: st, accountId: acct, amountPence: -1, postedOn: '2026-01-01', status: 'staged' });
    await makeTransaction(db, { statementId: st, accountId: acct, amountPence: -1, postedOn: '2026-01-02', isTransfer: true });
    await makeTransaction(db, { statementId: st, accountId: acct, amountPence: -1, postedOn: '2026-02-03' });
    expect(await firstPostedDate(db)).toBe('2026-02-03');
  });
});
