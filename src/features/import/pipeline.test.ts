import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db/types';
import { createAccount } from '@/lib/data/accounts';
import { MemoryFileStore, setFileStore } from '@/lib/import/file-store';
import { buildInvestecPdf, type SynthRow } from '@/lib/import/testing/synth';
import type { AmexCsvMapping } from '@/lib/import/amex-csv';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { approveStatement, stageUpload } from './api';
import {
  confirmCsvImport, DuplicateStatementError, findOverlaps, getSavedMapping, getStatement, ImportError, listReviewItems, previewCsv,
  rejectStatement, resolveReviewItem,
} from './pipeline';
import { closeRecapHook, registerCloseRecapHook } from '@/features/agent/recap-hook';
import { postHooks } from './post-hooks';

let root: TestDb;
let db: Db;
let other: Db;
let store: MemoryFileStore;
let investec: string;
let amex: string;
let owner: string;

beforeAll(async () => {
  root = await createTestDb();
  owner = await createUser(root);
  db = asUser(root, owner);
  other = asUser(root, await createUser(root));
});
afterAll(async () => { await root.pg.close(); });
beforeEach(async () => {
  store = new MemoryFileStore();
  setFileStore(store);
  await root.query('delete from agent_recaps');
  await root.query('delete from agent_proposals');
  await root.query('delete from import_audit');
  await root.query('delete from review_queue');
  await root.query('delete from category_history');
  await root.query('delete from transaction_tags');
  await root.query('delete from tags');
  await root.query('delete from category_rules');
  await root.query('delete from transactions');
  await root.query('delete from statements');
  await root.query('delete from app_settings');
  await root.query('delete from accounts');
  investec = (await createAccount(db, { name: 'Test current', institution: 'investec', kind: 'current', maskLast4: '5678' })).id;
  amex = (await createAccount(db, { name: 'Test card', institution: 'amex', kind: 'credit_card', maskLast4: '4321' })).id;
});

const ROWS: SynthRow[] = [
  { date: '1 Jul 2026', desc: ['BROUGHT FORWARD'], bal: '1,000.00CR' },
  { date: '2 Jul 2026', desc: ['TESTCAFE LONDON'], out: '45.50', bal: '954.50CR' },
  { date: '10 Jul 2026', desc: ['SALARY EXAMPLE LTD'], in: '2,000.00', bal: '2,954.50CR' },
  { date: '20 Jul 2026', desc: ['AMEX CARD PAYMENT'], out: '300.00', bal: '2,654.50CR' },
  { date: '23 Jul 2026', desc: ['CARRIED FORWARD'], bal: '2,654.50CR' },
];
const pdf = (rows: SynthRow[] = ROWS, period: [string, string] = ['1 July 2026', '23 July 2026']) =>
  buildInvestecPdf({ period, accountNumber: '123456/78', pages: [rows] });
const events = async (statementId: string) =>
  (await db.query<{ event: string }>('select event from import_audit where statement_id = $1 order by created_at, id', [statementId])).map((e) => e.event);

describe('stageUpload + approveStatement (Investec PDF)', () => {
  it('stages, parses, reconciles, stores the file privately and writes the audit trail', async () => {
    const bytes = await pdf();
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes, accountId: investec });
    const s = (await getStatement(db, statementId))!;
    expect(s).toMatchObject({ status: 'reconciled', openingBalancePence: 100000, closingBalancePence: 265450, computedClosingPence: 265450, periodStart: '2026-07-01', periodEnd: '2026-07-23', sourceFormat: 'investec_pdf' });
    const sha = createHash('sha256').update(bytes).digest('hex');
    expect(s.storagePath).toBe(`${owner}/${sha}.pdf`);
    expect(store.files.get(s.storagePath!)).toEqual(bytes);
    const tx = await db.query<{ status: string; amount_pence: number }>('select status, amount_pence from transactions where statement_id = $1 order by source_line_no', [statementId]);
    expect(tx).toEqual([{ status: 'staged', amount_pence: -4550 }, { status: 'staged', amount_pence: 200000 }, { status: 'staged', amount_pence: -30000 }]);
    expect(await events(statementId)).toEqual(['uploaded', 'parsed', 'reconciled', 'transfers_matched', 'categorised']);
    // nothing without a rule goes to the review queue (categorisation stub matches nothing)
    expect(await listReviewItems(db, statementId)).toHaveLength(3);
  });

  it('finds the account by the last 4 digits when none is given, and asks when it cannot', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf() });
    expect((await getStatement(db, statementId))!.accountId).toBe(investec);
    await root.query("update accounts set mask_last4 = '9999' where id = $1", [investec]);
    await expect(stageUpload(db, { fileName: 'b.pdf', bytes: await pdf(ROWS, ['2 July 2026', '23 July 2026']) })).rejects.toMatchObject({ code: 'account_required' });
  });

  it('refuses to approve a statement that does not reconcile, and posts nothing', async () => {
    const bad = structuredClone(ROWS);
    bad[4].bal = '2,654.60CR';
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(bad), accountId: investec });
    const s = (await getStatement(db, statementId))!;
    expect(s.status).toBe('failed');
    expect(s.failureReason).toContain('does_not_reconcile: 10 pence');
    expect(s.computedClosingPence).toBe(265450);
    await expect(approveStatement(db, statementId)).rejects.toMatchObject({ code: 'not_reconciled' });
    const posted = await db.query("select 1 from transactions where status = 'posted'");
    expect(posted).toHaveLength(0);
    expect(await events(statementId)).toContain('approve_refused');
    expect(await events(statementId)).toContain('reconcile_failed');
  });

  it('re-runs the gate at approval: a staged line changed after reconciling blocks posting', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    await root.query("update transactions set amount_pence = amount_pence - 1 where statement_id = $1 and source_line_no = 1", [statementId]);
    await expect(approveStatement(db, statementId)).rejects.toMatchObject({ code: 'not_reconciled' });
    expect((await getStatement(db, statementId))!.status).toBe('reconciled');
  });

  it('approval posts the lines, records audit rows and runs the post hooks', async () => {
    const calls: string[] = [];
    postHooks.push(async (_d, id) => { calls.push(id); });
    try {
      const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
      await approveStatement(db, statementId);
      const s = (await getStatement(db, statementId))!;
      expect(s.status).toBe('posted');
      expect(s.approvedAt).not.toBeNull();
      expect(s.postedAt).not.toBeNull();
      expect((await db.query("select 1 from transactions where statement_id = $1 and status = 'posted'", [statementId]))).toHaveLength(3);
      expect(await events(statementId)).toEqual(expect.arrayContaining(['approved', 'posted']));
      expect(calls).toEqual([statementId]);
      await expect(approveStatement(db, statementId)).rejects.toMatchObject({ code: 'not_reconciled' }); // not twice
    } finally {
      postHooks.pop();
    }
  });

  it('posting a statement writes a close recap for its cycle (template when no model is configured)', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('ANTHROPIC_MODEL', '');
    registerCloseRecapHook();
    registerCloseRecapHook(); // idempotent
    try {
      expect(postHooks.filter((h) => h === closeRecapHook)).toHaveLength(1);
      const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
      await approveStatement(db, statementId);
      const recaps = await db.query<{ source: string }>('select source from agent_recaps where statement_id = $1', [statementId]);
      expect(recaps).toEqual([{ source: 'template' }]);
      expect(await events(statementId)).not.toContain('post_hook_failed');
    } finally {
      postHooks.splice(postHooks.indexOf(closeRecapHook), 1);
      vi.unstubAllEnvs();
    }
  });

  it('a failing post hook is recorded and does not undo the posting', async () => {
    postHooks.push(async () => { throw new Error('boom'); });
    try {
      const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
      await approveStatement(db, statementId);
      expect((await getStatement(db, statementId))!.status).toBe('posted');
      expect(await events(statementId)).toContain('post_hook_failed');
    } finally {
      postHooks.pop();
    }
  });

  it('rejects the same file twice, but lets a failed one be re-processed', async () => {
    const bytes = await pdf();
    const first = await stageUpload(db, { fileName: 'a.pdf', bytes, accountId: investec });
    await expect(stageUpload(db, { fileName: 'copy.pdf', bytes, accountId: investec })).rejects.toBeInstanceOf(DuplicateStatementError);
    await rejectStatement(db, first.statementId);
    const again = await stageUpload(db, { fileName: 'a.pdf', bytes, accountId: investec });
    expect(again.statementId).toBe(first.statementId);
    expect((await getStatement(db, again.statementId))!.status).toBe('reconciled');
    expect(await db.query('select 1 from transactions where statement_id = $1', [again.statementId])).toHaveLength(3);
  });

  it('warns about an overlapping period and needs it acknowledged', async () => {
    const a = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    await approveStatement(db, a.statementId);
    const rows2: SynthRow[] = [
      { date: '15 Jul 2026', desc: ['BROUGHT FORWARD'], bal: '500.00CR' },
      { date: '16 Jul 2026', desc: ['TESTSHOP'], out: '5.00', bal: '495.00CR' },
      { date: '30 Jul 2026', desc: ['CARRIED FORWARD'], bal: '495.00CR' },
    ];
    const b = await stageUpload(db, { fileName: 'b.pdf', bytes: await pdf(rows2, ['15 July 2026', '30 July 2026']), accountId: investec });
    expect(await findOverlaps(db, b.statementId)).toHaveLength(1);
    await expect(approveStatement(db, b.statementId)).rejects.toMatchObject({ code: 'overlap_not_acknowledged' });
    await approveStatement(db, b.statementId, { acknowledgeOverlap: true });
    expect((await getStatement(db, b.statementId))!.status).toBe('posted');
  });

  it('fails (and shows why) when the statement belongs to a different account number', async () => {
    await root.query("update accounts set mask_last4 = '1111' where id = $1", [investec]);
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    expect((await getStatement(db, statementId))).toMatchObject({ status: 'failed' });
    expect((await getStatement(db, statementId))!.failureReason).toContain('account_mismatch');
  });

  it('records a parser failure on the statement instead of posting a guess', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(ROWS.slice(1)), accountId: investec });
    expect(await getStatement(db, statementId)).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('opening_balance_missing') });
  });

  it('review: choosing a category saves it and closes the item; other users cannot see the statement', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    const cat = (await db.one<{ id: string }>("insert into categories (name, bucket) values ('Eating out', 'flexible') returning id")).id;
    const [first] = await listReviewItems(db, statementId);
    await resolveReviewItem(db, first.queueId, cat, null);
    expect(await listReviewItems(db, statementId)).toHaveLength(2);
    expect((await db.one<{ category_id: string }>('select category_id from transactions where id = $1', [first.transactionId])).category_id).toBe(cat);
    expect(await other.query('select id from statements')).toHaveLength(0);
    expect(await other.query('select id from import_audit')).toHaveLength(0);
  });
});

describe('Amex CSV', () => {
  const CSV = [
    'Date,Description,Card Member,Amount',
    '21/07/2026,PAYMENT RECEIVED - THANK YOU,TEST PERSON,-300.00',
    '22/07/2026,TESTSHOP,TEST PERSON,12.50',
    '',
  ].join('\r\n');
  const bytes = new TextEncoder().encode(CSV);
  const mapping: AmexCsvMapping = {
    version: 1, delimiter: ',', headers: ['Date', 'Description', 'Card Member', 'Amount'],
    columns: { date: 'Date', description: 'Description', amount: 'Amount', reference: null, cardMember: 'Card Member', cardLast4: null },
    dateFormat: 'dd/mm/yyyy', chargesAre: 'positive',
  };

  it('waits for a confirmed mapping and balances, then reconciles against the user-entered balances', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'amex.csv', bytes, accountId: amex });
    expect((await getStatement(db, statementId))!.status).toBe('uploaded');
    const preview = await previewCsv(db, statementId);
    expect(preview.detected!.headers).toEqual(mapping.headers);
    expect(preview.saved).toBeNull();
    // owed 300.00 before, 12.50 after: ledger convention is negative
    await confirmCsvImport(db, statementId, { mapping, openingBalancePence: -30000, closingBalancePence: -1250 });
    const s = (await getStatement(db, statementId))!;
    expect(s).toMatchObject({ status: 'reconciled', computedClosingPence: -1250, periodStart: '2026-07-21', periodEnd: '2026-07-22', sourceFormat: 'amex_csv' });
    expect((await db.query<{ amount_pence: number }>('select amount_pence from transactions where statement_id = $1 order by source_line_no', [statementId])).map((r) => r.amount_pence)).toEqual([30000, -1250]);
    expect(await getSavedMapping(db, amex)).toEqual(mapping);
    expect(await events(statementId)).toContain('mapping_confirmed');
  });

  it('fails the gate with the gap when the entered closing balance is wrong', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'amex.csv', bytes, accountId: amex });
    await confirmCsvImport(db, statementId, { mapping, openingBalancePence: -30000, closingBalancePence: -1300 });
    const s = (await getStatement(db, statementId))!;
    expect(s.status).toBe('failed');
    expect(s.failureReason).toContain('-50 pence');
    await expect(approveStatement(db, statementId)).rejects.toMatchObject({ code: 'not_reconciled' });
  });

  it('rejects a file whose headers differ from the saved mapping', async () => {
    const first = await stageUpload(db, { fileName: 'amex.csv', bytes, accountId: amex });
    await confirmCsvImport(db, first.statementId, { mapping, openingBalancePence: -30000, closingBalancePence: -1250 });
    const changed = new TextEncoder().encode(CSV.replace('Card Member', 'Cardmember Name'));
    const second = await stageUpload(db, { fileName: 'amex2.csv', bytes: changed, accountId: amex });
    expect((await previewCsv(db, second.statementId)).headersMatchSaved).toBe(false);
    await confirmCsvImport(db, second.statementId, { mapping, openingBalancePence: -30000, closingBalancePence: -1250 });
    expect(await getStatement(db, second.statementId)).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('header_mismatch') });
  });

  it('an Amex PDF fails as unverified instead of being guessed', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'amex.pdf', bytes: await pdf(), accountId: amex });
    expect(await getStatement(db, statementId)).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('amex_pdf_unverified') });
  });

  it('matches the card repayment to the Investec payment as one transfer (card spend counted once)', async () => {
    const inv = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    const card = await stageUpload(db, { fileName: 'amex.csv', bytes, accountId: amex });
    await confirmCsvImport(db, card.statementId, { mapping, openingBalancePence: -30000, closingBalancePence: -1250 });
    const t = await db.query<{ account_id: string; is_transfer: boolean; transfer_pair_id: string | null; amount_pence: number }>(
      'select account_id, is_transfer, transfer_pair_id, amount_pence from transactions where is_transfer',
    );
    expect(t).toHaveLength(2);
    expect(t[0].transfer_pair_id).toBe(t[1].transfer_pair_id);
    expect(t.map((x) => x.amount_pence).sort((a, b) => a - b)).toEqual([-30000, 30000]);
    expect(inv.statementId).not.toBe(card.statementId);
  });
});

describe('import errors', () => {
  it('rejects empty and unsupported files', async () => {
    await expect(stageUpload(db, { fileName: 'a.pdf', bytes: new Uint8Array(), accountId: investec })).rejects.toBeInstanceOf(ImportError);
    await expect(stageUpload(db, { fileName: 'a.txt', bytes: new Uint8Array([1]), accountId: investec })).rejects.toMatchObject({ code: 'unsupported_file' });
  });
});

describe('discarding staged lines', () => {
  it('rejects a statement whose staged line already has category history, tags and a review item, leaving posted lines alone', async () => {
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    const cat = (await db.one<{ id: string }>("insert into categories (name, bucket) values ('Discard test category', 'flexible') returning id")).id;
    const tag = (await db.one<{ id: string }>("insert into tags (name) values ('holiday') returning id")).id;
    const [first, second] = await listReviewItems(db, statementId);
    await resolveReviewItem(db, first.queueId, cat, null); // real recordCorrection writes category_history
    await db.query('insert into transaction_tags (transaction_id, tag_id) values ($1, $2)', [first.transactionId, tag]);
    expect((await db.query('select 1 from category_history where transaction_id = $1', [first.transactionId])).length).toBeGreaterThan(0);

    // an unrelated posted statement on another account
    const other2 = await createAccount(db, { name: 'Other', institution: 'other', kind: 'savings', maskLast4: '0000' });
    const postedStmt = (await db.one<{ id: string }>(
      "insert into statements (account_id, status, file_sha256) values ($1, 'posted', $2) returning id", [other2.id, 'f'.repeat(64)])).id;
    const postedTx = (await db.one<{ id: string }>(
      "insert into transactions (statement_id, account_id, posted_on, raw_description, amount_pence, status) values ($1, $2, '2026-07-01', 'KEEP', -100, 'posted') returning id",
      [postedStmt, other2.id])).id;
    await db.query("insert into category_history (transaction_id, to_category_id, changed_by) values ($1, $2, 'user')", [postedTx, cat]);

    await rejectStatement(db, statementId);
    expect((await getStatement(db, statementId))!.status).toBe('rejected');
    expect(await db.query('select 1 from transactions where statement_id = $1', [statementId])).toHaveLength(0);
    expect(await db.query('select 1 from category_history where transaction_id = $1', [first.transactionId])).toHaveLength(0);
    expect(await db.query('select 1 from review_queue where id = $1', [second.queueId])).toHaveLength(0);
    const audit = await db.one<{ detail: { lines: number; history: number; tags: number } }>(
      "select detail from import_audit where statement_id = $1 and event = 'staged_discarded'", [statementId]);
    expect(audit.detail).toMatchObject({ lines: 3, tags: 1 });
    expect(audit.detail.history).toBeGreaterThan(0);
    // posted line and its history untouched
    expect(await db.query('select 1 from transactions where id = $1', [postedTx])).toHaveLength(1);
    expect(await db.query('select 1 from category_history where transaction_id = $1', [postedTx])).toHaveLength(1);
  });

  it('never deletes posted lines of a statement, even if asked to reprocess the same file', async () => {
    const bytes = await pdf();
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes, accountId: investec });
    await approveStatement(db, statementId);
    await expect(rejectStatement(db, statementId)).rejects.toMatchObject({ code: 'already_posted' });
    await expect(stageUpload(db, { fileName: 'a.pdf', bytes, accountId: investec })).rejects.toBeInstanceOf(DuplicateStatementError);
    expect(await db.query("select 1 from transactions where statement_id = $1 and status = 'posted'", [statementId])).toHaveLength(3);
  });
});

describe('with the real categorisation and subscription lanes', () => {
  it('applies a matching rule to the staged line, queues only the unmatched ones, and the real post hooks run clean', async () => {
    const cat = (await db.one<{ id: string }>("insert into categories (name, bucket) values ('Real rule category', 'flexible') returning id")).id;
    await db.query("insert into category_rules (pattern, match_type, category_id, source) values ('TESTCAFE', 'contains', $1, 'seed')", [cat]);
    const { statementId } = await stageUpload(db, { fileName: 'a.pdf', bytes: await pdf(), accountId: investec });
    const cafe = await db.one<{ category_id: string | null }>("select category_id from transactions where statement_id = $1 and raw_description like 'TESTCAFE%'", [statementId]);
    expect(cafe.category_id).toBe(cat);
    expect(await listReviewItems(db, statementId)).toHaveLength(2);
    await approveStatement(db, statementId);
    expect((await getStatement(db, statementId))!.status).toBe('posted');
    expect(await events(statementId)).not.toContain('post_hook_failed');
  });
});
