import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeStatement, makeTransaction } from '@/test/factories';
import { matchTransfers } from './transfers';

let root: TestDb;
let db: Db;
let inv: string, card: string, invStmt: string, cardStmt: string;

beforeAll(async () => {
  root = await createTestDb();
  db = asUser(root, await createUser(root));
});
afterAll(async () => { await root.pg.close(); });
beforeEach(async () => {
  for (const t of ['review_queue', 'transactions', 'statements', 'accounts']) await root.query(`delete from ${t}`);
  inv = await makeAccount(db, { institution: 'investec', kind: 'current' });
  card = await makeAccount(db, { institution: 'amex', kind: 'credit_card', maskLast4: '4321' });
  invStmt = await makeStatement(db, inv, { status: 'reconciled' });
  cardStmt = await makeStatement(db, card, { status: 'reconciled' });
});

const tx = (statementId: string, accountId: string, amountPence: number, postedOn: string) =>
  makeTransaction(db, { statementId, accountId, amountPence, postedOn, status: 'staged' });
const flags = async (id: string) => db.one<{ is_transfer: boolean; transfer_pair_id: string | null }>('select is_transfer, transfer_pair_id from transactions where id = $1', [id]);
const queued = async () => (await db.query<{ transaction_id: string; reason: string }>('select transaction_id, reason from review_queue where resolved_at is null')).map((r) => r);

describe('transfer matching', () => {
  it('pairs exactly one outflow with exactly one inflow of the same amount within 7 days', async () => {
    const out = await tx(invStmt, inv, -30000, '2026-07-20');
    const inn = await tx(cardStmt, card, 30000, '2026-07-27'); // 7 days: inside the window
    expect(await matchTransfers(db, invStmt)).toEqual({ paired: 1, queued: 0 });
    const a = await flags(out), b = await flags(inn);
    expect(a.is_transfer && b.is_transfer).toBe(true);
    expect(a.transfer_pair_id).not.toBeNull();
    expect(a.transfer_pair_id).toBe(b.transfer_pair_id);
    expect(await queued()).toEqual([]);
  });

  it('does not pair outside the 7-day window, a different amount, or two accounts of the same kind', async () => {
    const out = await tx(invStmt, inv, -30000, '2026-07-20');
    await tx(cardStmt, card, 30000, '2026-07-28'); // 8 days
    await tx(cardStmt, card, 30001, '2026-07-21');
    const inv2 = await makeAccount(db, { institution: 'investec', kind: 'current', maskLast4: '2222' });
    await tx(await makeStatement(db, inv2, { status: 'reconciled' }), inv2, 30000, '2026-07-21');
    await matchTransfers(db, invStmt);
    expect((await flags(out)).is_transfer).toBe(false);
  });

  it('leaves an ambiguous match unmatched and queues it for review (never guesses)', async () => {
    const out = await tx(invStmt, inv, -30000, '2026-07-20');
    const in1 = await tx(cardStmt, card, 30000, '2026-07-21');
    const in2 = await tx(cardStmt, card, 30000, '2026-07-22');
    const res = await matchTransfers(db, invStmt);
    expect(res.paired).toBe(0);
    for (const id of [out, in1, in2]) expect((await flags(id)).is_transfer).toBe(false);
    expect(await queued()).toEqual([{ transaction_id: out, reason: 'possible_transfer' }]);
    // running again does not duplicate the queue entry
    await matchTransfers(db, invStmt);
    expect(await queued()).toHaveLength(1);
  });

  it('two identical outflows and two identical inflows stay unmatched (each has two candidates)', async () => {
    await tx(invStmt, inv, -5000, '2026-07-20');
    await tx(invStmt, inv, -5000, '2026-07-21');
    await tx(cardStmt, card, 5000, '2026-07-21');
    await tx(cardStmt, card, 5000, '2026-07-22');
    expect((await matchTransfers(db, cardStmt)).paired).toBe(0);
    expect(await db.query('select 1 from transactions where is_transfer')).toHaveLength(0);
    expect((await queued()).length).toBeGreaterThan(0);
  });

  it('a card payment received with no counterpart on the current account is queued, not treated as spend or income', async () => {
    const inn = await tx(cardStmt, card, 30000, '2026-07-21');
    await tx(invStmt, inv, -4550, '2026-07-02'); // unrelated outflow
    const res = await matchTransfers(db, cardStmt);
    expect(res).toEqual({ paired: 0, queued: 1 });
    expect(await queued()).toEqual([{ transaction_id: inn, reason: 'possible_transfer' }]);
    expect((await flags(inn)).is_transfer).toBe(false);
  });

  it('an unmatched current-account outflow is left alone (it is ordinary spend)', async () => {
    await tx(invStmt, inv, -4550, '2026-07-02');
    expect(await matchTransfers(db, invStmt)).toEqual({ paired: 0, queued: 0 });
  });

  it('ignores counterparts on statements that are failed or not yet reconciled', async () => {
    const out = await tx(invStmt, inv, -30000, '2026-07-20');
    const failed = await makeStatement(db, card, { status: 'failed' });
    await tx(failed, card, 30000, '2026-07-21');
    await matchTransfers(db, invStmt);
    expect((await flags(out)).is_transfer).toBe(false);
  });
});
