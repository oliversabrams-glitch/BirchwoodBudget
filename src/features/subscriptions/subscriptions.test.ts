import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { checkCancelledAfterImport, detectSubscriptions } from './api';
import { listSubscriptions, requestCancel, setSubscriptionIgnored, subscriptionTotals } from './repo';

let root: TestDb;
let db: Db;
let inv: string;
let amex: string;
let stmt: Record<string, string>;

beforeAll(async () => {
  root = await createTestDb();
});
afterAll(async () => {
  await root.pg.close();
});
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  inv = await makeAccount(db, { name: 'Test current', maskLast4: '1234' });
  amex = await makeAccount(db, { name: 'Test card', institution: 'amex', kind: 'credit_card', maskLast4: '5678' });
  stmt = { inv: await makeStatement(db, inv), amex: await makeStatement(db, amex) };
});

const charge = (acct: 'inv' | 'amex', merchant: string, postedOn: string, pence: number, extra: { categoryId?: string; isTransfer?: boolean; status?: 'staged' | 'posted' } = {}) =>
  makeTransaction(db, {
    statementId: stmt[acct], accountId: acct === 'inv' ? inv : amex, amountPence: -pence, postedOn, merchant, description: merchant.toUpperCase(), ...extra,
  });

const monthly = async (acct: 'inv' | 'amex', merchant: string, pence: number | number[], dates = ['2026-08-06', '2026-09-06', '2026-10-06', '2026-11-06']) => {
  const ids: string[] = [];
  for (const [i, d] of dates.entries()) ids.push(await charge(acct, merchant, d, Array.isArray(pence) ? pence[i] : pence));
  return ids;
};

const byMerchant = async (name: string) => (await listSubscriptions(db)).filter((s) => s.merchant === name);

describe('detectSubscriptions', () => {
  it('detects monthly and annual subscriptions across both accounts with exact costs', async () => {
    await monthly('amex', 'StreamBox', 1899);
    await monthly('inv', 'Greenway Gym', 3499);
    await charge('amex', 'CloudVault Annual', '2025-11-03', 4800);
    await charge('amex', 'CloudVault Annual', '2026-11-03', 4800);
    await detectSubscriptions(db);
    const subs = await listSubscriptions(db);
    expect(subs.map((s) => [s.merchant, s.cadence, s.annualPence, s.accountLast4]).sort()).toEqual([
      ['CloudVault Annual', 'annual', 4800, '5678'],
      ['Greenway Gym', 'monthly', 41988, '1234'],
      ['StreamBox', 'monthly', 22788, '5678'],
    ]);
    const t = subscriptionTotals(subs);
    expect(t).toMatchObject({ annualPence: 41988 + 22788 + 4800, counted: 3, unknownCount: 0 });
    expect(Number.isInteger(t.monthlyPence)).toBe(true);
  });

  it('rejects irregular charges, one-offs, transfers, staged rows, income, loan payments and pot contributions', async () => {
    await monthly('amex', 'Irregular Shop', 1000, ['2026-06-01', '2026-06-21', '2026-08-12', '2026-09-12']);
    await monthly('amex', 'Only Two', 1000, ['2026-10-06', '2026-11-06']);
    await monthly('inv', 'Transfer Thing', 5000).then(async (ids) => {
      await db.query('update transactions set is_transfer = true where id = any($1::uuid[])', [ids]);
    });
    for (const d of ['2026-08-06', '2026-09-06', '2026-10-06']) await charge('inv', 'Staged Thing', d, 700, { status: 'staged' });
    const inc = await makeCategory(db, { name: 'Pay', bucket: 'income' });
    for (const d of ['2026-08-06', '2026-09-06', '2026-10-06']) await charge('inv', 'Payroll Thing', d, 90000, { categoryId: inc });
    const loanTx = await monthly('inv', 'Loan Co', 20000);
    const loan = await db.one<{ id: string }>(`insert into loans (name, lender, opening_balance_pence, balance_pence, balance_as_of, payment_pence, payment_day) values ('L','Loan Co',1,1,'2026-11-01',20000,6) returning id`);
    for (const [i, t] of loanTx.entries()) await db.query('insert into loan_payments (loan_id, paid_on, amount_pence, transaction_id) values ($1, $2, 20000, $3)', [loan.id, ['2026-08-06', '2026-09-06', '2026-10-06', '2026-11-06'][i], t]);
    const potTx = await monthly('inv', 'Pot Saver', 5000);
    const pot = await db.one<{ id: string }>(`insert into pots (name, target_pence, due_on) values ('P', 100000, '2027-01-01') returning id`);
    for (const t of potTx) await db.query(`insert into pot_contributions (pot_id, cycle_id, amount_pence, transaction_id) values ($1, '2026-11', 5000, $2)`, [pot.id, t]);
    await detectSubscriptions(db);
    expect(await listSubscriptions(db)).toEqual([]);
  });

  it('detects a subscription-like charge in a FIXED-bucket category (bucket is not a signal)', async () => {
    const fixed = await makeCategory(db, { name: 'Subscriptions', bucket: 'fixed' });
    for (const d of ['2026-08-06', '2026-09-06', '2026-10-06']) await charge('amex', 'StreamBox', d, 1899, { categoryId: fixed });
    await detectSubscriptions(db);
    expect((await listSubscriptions(db)).map((s) => s.merchant)).toEqual(['StreamBox']);
  });

  it('ignore: excluded from totals, flags and pointers, not resurrected by detection; restore brings it back', async () => {
    await monthly('amex', 'StreamBox', [1799, 1799, 1899, 1899]);
    await monthly('inv', 'Council Tax Co', 24000);
    await detectSubscriptions(db);
    const ct = (await byMerchant('Council Tax Co'))[0];
    await setSubscriptionIgnored(db, ct.id, true);
    await detectSubscriptions(db);
    await detectSubscriptions(db);
    const subs = await listSubscriptions(db);
    expect(subs).toHaveLength(2); // not duplicated by re-detection
    expect(subs.find((s) => s.id === ct.id)).toMatchObject({ status: 'ignored', flags: [] });
    expect(subscriptionTotals(subs)).toMatchObject({ counted: 1, annualPence: 22788 });
    await expect(setSubscriptionIgnored(db, ct.id, true)).rejects.toThrow(/ignored/);
    await setSubscriptionIgnored(db, ct.id, false);
    expect(subscriptionTotals(await listSubscriptions(db))).toMatchObject({ counted: 2, annualPence: 22788 + 288000 });
    expect((await byMerchant('Council Tax Co'))[0].status).toBe('active');
    const audit = await db.query<{ event: string }>(`select event from import_audit where event like 'subscription_%' order by created_at`);
    expect(audit.map((a) => a.event)).toEqual(['subscription_ignored', 'subscription_unignored']);
  });

  it('is idempotent: re-running adds no rows or events', async () => {
    await monthly('amex', 'StreamBox', [1799, 1799, 1899, 1899]);
    await detectSubscriptions(db);
    const counts = async () => ({
      subs: (await db.one<{ n: number }>('select count(*)::int n from subscriptions')).n,
      events: (await db.one<{ n: number }>('select count(*)::int n from subscription_events')).n,
    });
    const first = await counts();
    await detectSubscriptions(db);
    await detectSubscriptions(db);
    expect(await counts()).toEqual(first);
    expect(first.subs).toBe(1);
  });

  it('adopts an existing row (no duplicate subscription) when the merchant already exists', async () => {
    await monthly('amex', 'StreamBox', 1899);
    await db.query(`insert into subscriptions (merchant, account_id, cadence, status) values ('StreamBox', $1, 'unknown', 'active')`, [amex]);
    await detectSubscriptions(db);
    const subs = await listSubscriptions(db);
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ cadence: 'monthly', lastAmountPence: 1899 });
  });
});

describe('flags', () => {
  it('flags a price rise only when it meets the setting threshold', async () => {
    await monthly('amex', 'StreamBox', [1799, 1799, 1899, 1899]);
    await detectSubscriptions(db);
    const [s] = await byMerchant('StreamBox');
    expect(s.flags).toContainEqual(expect.objectContaining({ kind: 'price_rise', fromPence: 1799, toPence: 1899 }));
    await setSetting(db, 'subscription_price_rise_min_pence', 101);
    expect((await byMerchant('StreamBox'))[0].flags.filter((f) => f.kind === 'price_rise')).toEqual([]);
    await setSetting(db, 'subscription_price_rise_min_pence', 100);
    expect((await byMerchant('StreamBox'))[0].flags.filter((f) => f.kind === 'price_rise')).toHaveLength(1);
  });

  it('flags a duplicate when charged twice in one cycle (latest cycle) and keeps cadence monthly', async () => {
    const ids = await monthly('amex', 'AudioBooks Plus', 899, ['2026-08-18', '2026-09-18', '2026-10-18', '2026-11-18']);
    const extra = await charge('amex', 'AudioBooks Plus', '2026-11-21', 899);
    await detectSubscriptions(db);
    const [s] = await byMerchant('AudioBooks Plus');
    expect(s.cadence).toBe('monthly');
    expect(s.flags).toContainEqual({ kind: 'duplicate', reason: 'twice_in_cycle', txIds: [extra] });
    expect(ids).not.toContain(extra);
  });

  it('flags a duplicate when the same merchant is charged on both accounts', async () => {
    await monthly('amex', 'StreamBox', 1899);
    await monthly('inv', 'streambox', 1899);
    await detectSubscriptions(db);
    const subs = await listSubscriptions(db);
    expect(subs).toHaveLength(2);
    for (const s of subs) expect(s.flags).toContainEqual(expect.objectContaining({ kind: 'duplicate', reason: 'two_accounts' }));
  });

  it('flags new when first seen in the latest imported cycle, and not older ones', async () => {
    // weekly: 4 charges inside the latest cycle (24 Oct - 23 Nov) are enough to detect it
    for (const d of ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']) await charge('inv', 'Fresh Weekly Box', d, 500);
    await monthly('amex', 'Old Sub', 899);
    await detectSubscriptions(db);
    expect((await byMerchant('Fresh Weekly Box'))[0]).toMatchObject({ cadence: 'weekly', annualPence: 26000 });
    expect((await byMerchant('Fresh Weekly Box'))[0].flags).toContainEqual({ kind: 'new' });
    expect((await byMerchant('Old Sub'))[0].flags.filter((f) => f.kind === 'new')).toEqual([]);
  });
});

describe('cancel flow', () => {
  it('marks cancel requested, records an event, and never invents cancellation details', async () => {
    await monthly('amex', 'StreamBox', 1899);
    await detectSubscriptions(db);
    const [s] = await byMerchant('StreamBox');
    const plan = await requestCancel(db, s.id, '2026-11-25');
    const [after] = await byMerchant('StreamBox');
    expect(after).toMatchObject({ status: 'cancel_requested', cancelRequestedOn: '2026-11-25' });
    const ev = await db.query<{ kind: string }>(`select kind from subscription_events where subscription_id = $1 and kind = 'cancel_requested'`, [s.id]);
    expect(ev).toHaveLength(1);
    const all = [...plan.steps, plan.draft].join('\n');
    expect(plan.steps[0]).toContain('Find the cancel option in your StreamBox account');
    expect(all).not.toMatch(/https?:|www\.|\d{5}/);
    expect(plan.draft).toContain('£18.99');
    expect(plan.draft).toContain('6 November 2026');
    expect(plan.draft).toContain('ending 5678');
    // asking again changes nothing
    await requestCancel(db, s.id, '2026-12-01');
    expect((await byMerchant('StreamBox'))[0].cancelRequestedOn).toBe('2026-11-25');
  });

  it('draft shows unknown details as visible placeholders, not guesses', async () => {
    const a = await makeAccount(db, { name: 'Mystery', maskLast4: null });
    const sid = await db.one<{ id: string }>(`insert into subscriptions (merchant, account_id, status) values ('Mystery Co', $1, 'active') returning id`, [a]);
    const plan = await requestCancel(db, sid.id, '2026-11-25');
    expect(plan.draft).toContain('[add the date and amount of your latest charge]');
    expect(plan.draft).toContain('[add from your statement]');
  });

  it('after an import: a new charge flags it; a full cadence with no charge confirms stopped', async () => {
    await monthly('amex', 'StreamBox', 1899);
    await monthly('inv', 'Greenway Gym', 3499);
    await detectSubscriptions(db);
    const stream = (await byMerchant('StreamBox'))[0];
    const gym = (await byMerchant('Greenway Gym'))[0];
    await requestCancel(db, stream.id, '2026-11-10');
    await requestCancel(db, gym.id, '2026-11-10');

    // New amex statement: StreamBox charged again; the gym is on the other account.
    const next = await makeStatement(db, amex, { periodStart: '2026-11-24', periodEnd: '2026-12-23' });
    const again = await makeTransaction(db, { statementId: next, accountId: amex, amountPence: -1899, postedOn: '2026-12-06', merchant: 'StreamBox' });
    await checkCancelledAfterImport(db, next);
    const s1 = (await byMerchant('StreamBox'))[0];
    expect(s1.status).toBe('cancel_requested');
    expect(s1.flags).toContainEqual({ kind: 'charge_after_cancel', postedOn: '2026-12-06', txIds: [again] });
    expect((await byMerchant('Greenway Gym'))[0].status).toBe('cancel_requested'); // other account: untouched
    await checkCancelledAfterImport(db, next); // idempotent
    const seen = await db.query(`select 1 from subscription_events where kind = 'charge_seen_after_cancel'`);
    expect(seen).toHaveLength(1);

    // Investec statement running past 10 Nov + 35 days with no gym charge: stopped. StreamBox stays flagged.
    const invNext = await makeStatement(db, inv, { periodStart: '2026-11-24', periodEnd: '2026-12-23' });
    await checkCancelledAfterImport(db, invNext);
    expect((await byMerchant('Greenway Gym'))[0].status).toBe('stopped');
    expect((await byMerchant('StreamBox'))[0].status).toBe('cancel_requested');
  });

  it('confirms stopped only once the whole cadence period has passed', async () => {
    await monthly('inv', 'Greenway Gym', 3499);
    await detectSubscriptions(db);
    const gym = (await byMerchant('Greenway Gym'))[0];
    await requestCancel(db, gym.id, '2026-11-10');
    const early = await makeStatement(db, inv, { periodStart: '2026-11-24', periodEnd: '2026-12-10' });
    await checkCancelledAfterImport(db, early);
    expect((await byMerchant('Greenway Gym'))[0].status).toBe('cancel_requested');
    const full = await makeStatement(db, inv, { periodStart: '2026-12-11', periodEnd: '2026-12-23' });
    await checkCancelledAfterImport(db, full);
    const after = (await byMerchant('Greenway Gym'))[0];
    expect(after.status).toBe('stopped');
    expect(await db.query(`select 1 from subscription_events where kind = 'confirmed_stopped'`)).toHaveLength(1);
    expect(subscriptionTotals(await listSubscriptions(db)).counted).toBe(0); // a stopped one no longer counts
  });
});

describe('isolation', () => {
  it('another user cannot see or affect these subscriptions', async () => {
    await monthly('amex', 'StreamBox', 1899);
    await detectSubscriptions(db);
    const other = asUser(root, await createUser(root));
    expect(await listSubscriptions(other)).toEqual([]);
    expect(await other.query('select * from subscription_events')).toEqual([]);
    await expect(requestCancel(other, (await byMerchant('StreamBox'))[0].id)).rejects.toThrow(/not found/i);
  });
});
