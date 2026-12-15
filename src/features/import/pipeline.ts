/**
 * The import pipeline: stage -> parse -> reconcile -> write staged transactions -> categorise -> review -> approve -> post.
 * Plain module: no `server-only` and no Next runtime imports, so the migration CLI can load it (see api.ts).
 * Every step appends to import_audit. Nothing is posted unless the statement ties to its printed closing balance
 * and the user approved it (binding rule 3).
 */
import { createHash } from 'node:crypto';
import { recordCorrection, suggestCategories } from '@/features/categorise/api';
import { getAccount, type Account } from '@/lib/data/accounts';
import { camelRows } from '@/lib/data/map';
import type { Db } from '@/lib/db/types';
import { adapterFor } from '@/lib/import/registry';
import { fail, type ParsedStatement, type SourceFormat } from '@/lib/import/adapter';
import { AMEX_CSV_PARSER_VERSION, amexCsvAdapter, detectCsvHeader, decodeCsv, checkHeaders, validateMapping, type AmexCsvMapping } from '@/lib/import/amex-csv';
import { getFileStore, storagePath } from '@/lib/import/file-store';
import { INVESTEC_PARSER_VERSION } from '@/lib/import/investec';
import { reconcile } from '@/lib/import/reconcile';
import { matchTransfers } from '@/lib/import/transfers';
import { NotImplemented } from '@/lib/types';
import type { Pence } from '@/lib/money';
import { postHooks } from './post-hooks';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const NO_RULE = 'No matching rule';

export class ImportError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'ImportError';
  }
}
export class DuplicateStatementError extends ImportError {
  constructor(public existingStatementId: string) {
    super('duplicate_statement', 'This file has already been imported.');
  }
}

// ---------- audit ----------

export async function audit(db: Db, statementId: string | null, event: string, detail: Record<string, unknown> = {}): Promise<void> {
  await db.query('insert into import_audit (statement_id, event, detail) values ($1, $2, $3::jsonb)', [statementId, event, JSON.stringify(detail)]);
}

// ---------- types ----------

export type StatementStatus = 'uploaded' | 'parsed' | 'reconciled' | 'failed' | 'approved' | 'posted' | 'rejected';

export interface StatementRow {
  id: string;
  accountId: string;
  periodStart: string | null;
  periodEnd: string | null;
  openingBalancePence: Pence | null;
  closingBalancePence: Pence | null;
  computedClosingPence: Pence | null;
  status: StatementStatus;
  storagePath: string | null;
  fileSha256: string;
  sourceFormat: SourceFormat | null;
  parserVersion: string | null;
  failureReason: string | null;
  createdAt: string;
  approvedAt: string | null;
  postedAt: string | null;
}

const STATEMENT_COLS = `id, account_id, period_start, period_end, opening_balance_pence, closing_balance_pence, computed_closing_pence,
  status, storage_path, file_sha256, source_format, parser_version, failure_reason, created_at, approved_at, posted_at`;

export async function getStatement(db: Db, id: string): Promise<StatementRow | null> {
  const row = await db.maybeOne(`select ${STATEMENT_COLS} from statements where id = $1`, [id]);
  return row ? camelRows<StatementRow>([row])[0] : null;
}

async function requireStatement(db: Db, id: string): Promise<StatementRow> {
  const s = await getStatement(db, id);
  if (!s) throw new ImportError('statement_not_found', 'Statement not found.');
  return s;
}

async function currentOwner(db: Db): Promise<string> {
  const r = await db.one<{ id: string | null }>('select auth.uid() as id');
  if (!r.id) throw new ImportError('not_signed_in', 'Not signed in.');
  return r.id;
}

async function markFailed(db: Db, statementId: string, reason: string, detail?: string): Promise<void> {
  const text = detail ? `${reason}: ${detail}` : reason;
  await db.query("update statements set status = 'failed', failure_reason = $2 where id = $1", [statementId, text]);
  await audit(db, statementId, 'failed', { reason, detail: detail ?? null });
}

/**
 * Removes the STAGED lines of a statement and the rows that depend on them (review items, category history written by
 * the categorisation lane, tags), then audits the counts. Posted lines are never touched: every delete is restricted to
 * transactions whose status is 'staged'.
 */
export async function discardStaged(db: Db, statementId: string): Promise<{ lines: number; reviewItems: number; history: number; tags: number }> {
  const staged = "(select id from transactions where statement_id = $1 and status = 'staged')";
  const count = async (sql: string) => (await db.query(sql, [statementId])).length;
  const reviewItems = await count(`delete from review_queue where transaction_id in ${staged} returning id`);
  const history = await count(`delete from category_history where transaction_id in ${staged} returning id`);
  const tags = await count(`delete from transaction_tags where transaction_id in ${staged} returning id`);
  const lines = await count("delete from transactions where statement_id = $1 and status = 'staged' returning id");
  if (lines || reviewItems || history || tags) await audit(db, statementId, 'staged_discarded', { lines, reviewItems, history, tags });
  return { lines, reviewItems, history, tags };
}

// ---------- stage ----------

export interface StageInput { fileName: string; bytes: Uint8Array; accountId?: string }

export async function stageUpload(db: Db, input: StageInput): Promise<{ statementId: string }> {
  if (!input.bytes.length) throw new ImportError('empty_file', 'The file is empty.');
  if (input.bytes.length > MAX_UPLOAD_BYTES) throw new ImportError('file_too_large', 'The file is larger than 20 MB.');
  const ext = /\.(pdf|csv)$/i.exec(input.fileName)?.[1].toLowerCase();
  if (!ext) throw new ImportError('unsupported_file', 'Only PDF and CSV statements can be imported.');
  const sha = createHash('sha256').update(input.bytes).digest('hex');

  const existing = await db.maybeOne<{ id: string; status: StatementStatus }>('select id, status from statements where file_sha256 = $1', [sha]);
  let statementId: string | null = null;
  if (existing) {
    if (!['failed', 'rejected', 'uploaded'].includes(existing.status)) {
      await audit(db, existing.id, 'duplicate_rejected', { sha256: sha });
      throw new DuplicateStatementError(existing.id);
    }
    statementId = existing.id; // a failed/rejected/unfinished upload of the same file is re-processed, not duplicated
  }

  // Account: chosen by the user, or (Investec PDFs) the unique account whose last 4 the statement prints.
  const probe = { fileName: input.fileName, bytes: input.bytes };
  let account: Account | null = null;
  let preParsed: Awaited<ReturnType<typeof investecParse>> | null = null;
  if (input.accountId) {
    account = await getAccount(db, input.accountId);
    if (!account) throw new ImportError('account_not_found', 'Account not found.');
  } else if (ext === 'pdf') {
    preParsed = await investecParse(probe);
    if (preParsed.ok && preParsed.statement.accountLast4) {
      const matches = await db.query<{ id: string }>(
        "select id from accounts where institution = 'investec' and mask_last4 = $1 and not archived", [preParsed.statement.accountLast4],
      );
      if (matches.length === 1) account = await getAccount(db, matches[0].id);
    }
  }
  if (!account) throw new ImportError('account_required', 'Choose the account this statement belongs to.');

  const adapter = adapterFor(account.institution, probe);
  const owner = await currentOwner(db);
  const path = storagePath(owner, sha, ext);
  await getFileStore().put(path, input.bytes, ext === 'pdf' ? 'application/pdf' : 'text/csv');

  const sourceFormat: SourceFormat | null = adapter ? adapter.sourceFormat : null;
  const parserVersion = adapter?.sourceFormat === 'investec_pdf' ? INVESTEC_PARSER_VERSION : adapter?.sourceFormat === 'amex_csv' ? AMEX_CSV_PARSER_VERSION : null;
  if (statementId) {
    await db.query(
      `update statements set account_id = $2, status = 'uploaded', failure_reason = null, storage_path = $3, source_format = $4, parser_version = $5,
         computed_closing_pence = null, approved_at = null, posted_at = null where id = $1`,
      [statementId, account.id, path, sourceFormat, parserVersion],
    );
    await discardStaged(db, statementId);
    await audit(db, statementId, 'restaged', { sourceFormat });
  } else {
    const row = await db.one<{ id: string }>(
      `insert into statements (account_id, status, storage_path, file_sha256, source_format, parser_version)
       values ($1, 'uploaded', $2, $3, $4, $5) returning id`,
      [account.id, path, sha, sourceFormat, parserVersion],
    );
    statementId = row.id;
    await audit(db, statementId, 'uploaded', { sourceFormat, bytes: input.bytes.length, extension: ext });
  }

  if (!adapter) {
    await markFailed(db, statementId, 'no_adapter', 'There is no importer for this file type and account.');
    return { statementId };
  }
  if (adapter.sourceFormat === 'amex_csv') return { statementId }; // waits for the confirmed mapping and balances
  const parsed = preParsed ?? (await adapter.parse(probe));
  if (!parsed.ok) {
    await markFailed(db, statementId, parsed.reason, parsed.detail);
    return { statementId };
  }
  await applyParsed(db, statementId, account, parsed.statement);
  return { statementId };
}

async function investecParse(probe: { fileName: string; bytes: Uint8Array }) {
  const { investecPdfAdapter } = await import('@/lib/import/investec');
  return investecPdfAdapter.canParse(probe) ? investecPdfAdapter.parse(probe) : fail('not_a_pdf');
}

// ---------- Amex CSV: mapping + balances ----------

const mappingKey = (accountId: string) => `import.amex_csv_mapping.${accountId}`;

export async function getSavedMapping(db: Db, accountId: string): Promise<AmexCsvMapping | null> {
  const row = await db.maybeOne<{ value: unknown }>('select value from app_settings where key = $1', [mappingKey(accountId)]);
  return row && validateMapping(row.value) === null ? (row.value as AmexCsvMapping) : null;
}

export async function saveMapping(db: Db, accountId: string, mapping: AmexCsvMapping): Promise<void> {
  const bad = validateMapping(mapping);
  if (bad) throw new ImportError('mapping_invalid', bad);
  await db.query(
    `insert into app_settings (key, value) values ($1, $2::jsonb)
     on conflict (owner_id, key) do update set value = excluded.value`,
    [mappingKey(accountId), JSON.stringify(mapping)],
  );
}

export interface CsvPreview {
  detected: { delimiter: string; headers: string[]; dataRowCount: number } | null;
  saved: AmexCsvMapping | null;
  /** null when no saved mapping; otherwise whether this file's headers match it. */
  headersMatchSaved: boolean | null;
}

export async function previewCsv(db: Db, statementId: string): Promise<CsvPreview> {
  const s = await requireStatement(db, statementId);
  const bytes = s.storagePath ? await getFileStore().get(s.storagePath) : null;
  const text = bytes ? decodeCsv(bytes) : null;
  const detected = text ? detectCsvHeader(text) : null;
  const saved = await getSavedMapping(db, s.accountId);
  return {
    detected: detected ? { delimiter: detected.delimiter, headers: detected.headers, dataRowCount: detected.dataRowCount } : null,
    saved,
    headersMatchSaved: saved && detected ? checkHeaders(saved, detected.headers).ok : null,
  };
}

export interface ConfirmCsvInput {
  mapping: AmexCsvMapping;
  /** Ledger convention: owed on the card = negative. */
  openingBalancePence: Pence;
  closingBalancePence: Pence;
  periodStart?: string | null;
  periodEnd?: string | null;
  saveMapping?: boolean;
}

/** Runs the Amex CSV through the confirmed mapping and the user's balances, then reconciles. */
export async function confirmCsvImport(db: Db, statementId: string, input: ConfirmCsvInput): Promise<void> {
  const s = await requireStatement(db, statementId);
  if (s.sourceFormat !== 'amex_csv' || !['uploaded', 'failed'].includes(s.status)) {
    throw new ImportError('not_awaiting_mapping', 'This statement is not waiting for a column mapping.');
  }
  const account = await getAccount(db, s.accountId);
  if (!account) throw new ImportError('account_not_found', 'Account not found.');
  const bytes = s.storagePath ? await getFileStore().get(s.storagePath) : null;
  if (!bytes) throw new ImportError('file_missing', 'The stored file could not be read.');
  await audit(db, statementId, 'mapping_confirmed', { chargesAre: input.mapping.chargesAre, dateFormat: input.mapping.dateFormat });
  if (input.saveMapping !== false && validateMapping(input.mapping) === null) await saveMapping(db, s.accountId, input.mapping);
  const res = await amexCsvAdapter.parse({
    fileName: 'statement.csv', bytes,
    options: {
      mapping: input.mapping, openingBalancePence: input.openingBalancePence, closingBalancePence: input.closingBalancePence,
      periodStart: input.periodStart ?? null, periodEnd: input.periodEnd ?? null,
    },
  });
  if (!res.ok) {
    await markFailed(db, statementId, res.reason, res.detail);
    return;
  }
  await applyParsed(db, statementId, account, res.statement);
}

// ---------- apply a parsed statement ----------

export async function applyParsed(db: Db, statementId: string, account: Account, parsed: ParsedStatement): Promise<void> {
  if (parsed.accountLast4 && account.maskLast4 && parsed.accountLast4 !== account.maskLast4) {
    await markFailed(db, statementId, 'account_mismatch', 'The account number on the statement does not match the chosen account.');
    return;
  }
  await discardStaged(db, statementId);
  for (const l of parsed.lines) {
    await db.query(
      `insert into transactions (statement_id, account_id, posted_on, transaction_on, raw_description, amount_pence, running_balance_pence, source_line_no, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'staged')`,
      [statementId, account.id, l.postedOn, l.transactionOn, l.description, l.amountPence, l.runningBalancePence, l.lineNo],
    );
  }
  const rec = reconcile({ openingBalancePence: parsed.openingBalancePence, closingBalancePence: parsed.closingBalancePence, lines: parsed.lines });
  await db.query(
    `update statements set period_start = $2, period_end = $3, opening_balance_pence = $4, closing_balance_pence = $5, computed_closing_pence = $6,
       status = $7, failure_reason = $8 where id = $1`,
    [
      statementId, parsed.periodStart, parsed.periodEnd, parsed.openingBalancePence, parsed.closingBalancePence, rec.computedClosingPence,
      rec.ties ? 'reconciled' : 'failed',
      rec.ties ? null : `does_not_reconcile: ${rec.differencePence} pence${rec.firstBreakLineNo !== null ? `, first break at line ${rec.firstBreakLineNo}` : ''}`,
    ],
  );
  await audit(db, statementId, 'parsed', { lines: parsed.lines.length, warnings: parsed.warnings, accountLast4: parsed.accountLast4 });
  if (!rec.ties) {
    await audit(db, statementId, 'reconcile_failed', { differencePence: rec.differencePence, firstBreakLineNo: rec.firstBreakLineNo });
    return;
  }
  await audit(db, statementId, 'reconciled', { lines: parsed.lines.length });
  const tm = await matchTransfers(db, statementId);
  await audit(db, statementId, 'transfers_matched', { ...tm });
  await categoriseStaged(db, statementId);
}

async function categoriseStaged(db: Db, statementId: string): Promise<void> {
  const rows = await db.query<{ id: string; raw_description: string; merchant: string | null }>(
    'select id, raw_description, merchant from transactions where statement_id = $1 and not is_transfer and category_id is null order by source_line_no',
    [statementId],
  );
  if (!rows.length) return;
  const sugg = await suggestCategories(db, rows.map((r) => ({ description: r.raw_description, merchant: r.merchant })));
  let queued = 0;
  for (let i = 0; i < rows.length; i++) {
    const s = sugg[i];
    if (s?.categoryId) {
      await db.query('update transactions set category_id = $2, subcategory_id = $3 where id = $1', [rows[i].id, s.categoryId, s.subcategoryId]);
    } else {
      await db.query('insert into review_queue (transaction_id, reason) values ($1, $2)', [rows[i].id, NO_RULE]);
      queued++;
    }
  }
  await audit(db, statementId, 'categorised', { matched: rows.length - queued, needReview: queued });
}

// ---------- overlaps ----------

export interface Overlap { id: string; periodStart: string; periodEnd: string; status: StatementStatus }

export async function findOverlaps(db: Db, statementId: string): Promise<Overlap[]> {
  const rows = await db.query(
    `select o.id, o.period_start, o.period_end, o.status
       from statements s join statements o on o.account_id = s.account_id and o.id <> s.id
      where s.id = $1 and s.period_start is not null and o.period_start is not null
        and o.status in ('reconciled', 'approved', 'posted')
        and o.period_start <= s.period_end and o.period_end >= s.period_start
      order by o.period_start`,
    [statementId],
  );
  return camelRows<Overlap>(rows);
}

// ---------- approve ----------

export async function approveStatement(db: Db, statementId: string, opts: { acknowledgeOverlap?: boolean } = {}): Promise<void> {
  const s = await requireStatement(db, statementId);
  const refuse = async (code: string, message: string): Promise<never> => {
    await audit(db, statementId, 'approve_refused', { code });
    throw new ImportError(code, message);
  };
  if (s.status !== 'reconciled') {
    return refuse('not_reconciled', 'Only a statement that ties to its printed closing balance can be approved.');
  }
  if (s.openingBalancePence === null || s.closingBalancePence === null) {
    return refuse('balances_unknown', 'The statement balances are unknown, so it cannot be approved.');
  }
  // Re-run the gate on what is actually staged, not on a stored flag.
  const lines = await db.query<{ source_line_no: number; amount_pence: number; running_balance_pence: number | null }>(
    "select source_line_no, amount_pence, running_balance_pence from transactions where statement_id = $1 and status = 'staged' order by source_line_no",
    [statementId],
  );
  const rec = reconcile({
    openingBalancePence: s.openingBalancePence, closingBalancePence: s.closingBalancePence,
    lines: lines.map((l) => ({ lineNo: l.source_line_no, amountPence: l.amount_pence, runningBalancePence: l.running_balance_pence })),
  });
  if (!rec.ties) {
    return refuse('not_reconciled', `The staged lines do not tie to the printed closing balance (difference ${rec.differencePence} pence).`);
  }
  const overlaps = await findOverlaps(db, statementId);
  if (overlaps.length && !opts.acknowledgeOverlap) {
    return refuse('overlap_not_acknowledged', 'This statement overlaps one already imported for the same account. Confirm to continue.');
  }
  await db.tx(async (tx) => {
    await tx.query("update statements set status = 'approved', approved_at = now() where id = $1 and status = 'reconciled'", [statementId]);
    await audit(tx, statementId, 'approved', { overlaps: overlaps.length });
    await tx.query("update transactions set status = 'posted' where statement_id = $1 and status = 'staged'", [statementId]);
    await tx.query("update statements set status = 'posted', posted_at = now() where id = $1", [statementId]);
    await matchTransfers(tx, statementId);
    await audit(tx, statementId, 'posted', { lines: lines.length });
  });
  for (let i = 0; i < postHooks.length; i++) {
    try {
      await postHooks[i](db, statementId);
    } catch (e) {
      await audit(db, statementId, 'post_hook_failed', { hook: i, error: e instanceof NotImplemented ? 'not_implemented' : e instanceof Error ? e.name : 'error' });
    }
  }
}

export async function rejectStatement(db: Db, statementId: string): Promise<void> {
  const s = await requireStatement(db, statementId);
  if (s.status === 'posted' || s.status === 'approved') throw new ImportError('already_posted', 'A posted statement cannot be rejected here.');
  await discardStaged(db, statementId);
  await db.query("update statements set status = 'rejected' where id = $1", [statementId]);
  await audit(db, statementId, 'rejected');
}

// ---------- review queue ----------

export interface ReviewItem {
  queueId: string;
  transactionId: string;
  reason: string;
  postedOn: string;
  description: string;
  amountPence: Pence;
  categoryId: string | null;
  subcategoryId: string | null;
  suggestedCategoryId: string | null;
  suggestedSubcategoryId: string | null;
}

export async function listReviewItems(db: Db, statementId: string): Promise<ReviewItem[]> {
  const rows = await db.query(
    `select q.id as queue_id, t.id as transaction_id, q.reason, t.posted_on, t.raw_description as description, t.amount_pence,
            t.category_id, t.subcategory_id, q.suggested_category_id, q.suggested_subcategory_id
       from review_queue q join transactions t on t.id = q.transaction_id
      where t.statement_id = $1 and q.resolved_at is null
      order by t.source_line_no`,
    [statementId],
  );
  return camelRows<ReviewItem>(rows);
}

/** The user picks (or accepts) a category for a review item. Goes through recordCorrection (lane B) for history/rules. */
export async function resolveReviewItem(db: Db, queueId: string, categoryId: string, subcategoryId: string | null): Promise<void> {
  const q = await db.maybeOne<{ transaction_id: string; reason: string }>(
    'select transaction_id, reason from review_queue where id = $1 and resolved_at is null', [queueId],
  );
  if (!q) throw new ImportError('review_item_not_found', 'That review item is already resolved or does not exist.');
  try {
    await recordCorrection(db, q.transaction_id, categoryId, subcategoryId);
  } catch (e) {
    if (!(e instanceof NotImplemented)) throw e; // until lane B lands, the category is still saved below
  }
  await db.query('update transactions set category_id = $2, subcategory_id = $3 where id = $1', [q.transaction_id, categoryId, subcategoryId]);
  await db.query('update review_queue set resolved_at = now() where id = $1', [queueId]);
  const t = await db.one<{ statement_id: string }>('select statement_id from transactions where id = $1', [q.transaction_id]);
  await audit(db, t.statement_id, 'review_resolved', { transactionId: q.transaction_id, reason: q.reason });
}

/** A possible-transfer item the user says is NOT a transfer: closes the item and leaves the line as spend/income. */
export async function dismissReviewItem(db: Db, queueId: string): Promise<void> {
  const q = await db.maybeOne<{ transaction_id: string }>('select transaction_id from review_queue where id = $1 and resolved_at is null', [queueId]);
  if (!q) throw new ImportError('review_item_not_found', 'That review item is already resolved or does not exist.');
  await db.query('update review_queue set resolved_at = now() where id = $1', [queueId]);
  const t = await db.one<{ statement_id: string }>('select statement_id from transactions where id = $1', [q.transaction_id]);
  await audit(db, t.statement_id, 'review_dismissed', { transactionId: q.transaction_id });
}

// ---------- lists for the screen ----------

export interface StatementListItem extends StatementRow {
  accountName: string;
  accountMaskLast4: string | null;
  lineCount: number;
  moneyInPence: Pence;
  moneyOutPence: Pence;
  openReviewCount: number;
}

export async function listStatements(db: Db): Promise<StatementListItem[]> {
  const rows = await db.query(
    `select s.id, s.account_id, s.period_start, s.period_end, s.opening_balance_pence, s.closing_balance_pence, s.computed_closing_pence,
            s.status, s.storage_path, s.file_sha256, s.source_format, s.parser_version, s.failure_reason, s.created_at, s.approved_at, s.posted_at,
            a.name as account_name, a.mask_last4 as account_mask_last4,
            (select count(*)::int from transactions t where t.statement_id = s.id) as line_count,
            (select coalesce(sum(t.amount_pence) filter (where t.amount_pence > 0), 0)::bigint from transactions t where t.statement_id = s.id) as money_in_pence,
            (select coalesce(-sum(t.amount_pence) filter (where t.amount_pence < 0), 0)::bigint from transactions t where t.statement_id = s.id) as money_out_pence,
            (select count(*)::int from review_queue q join transactions t on t.id = q.transaction_id where t.statement_id = s.id and q.resolved_at is null) as open_review_count
       from statements s join accounts a on a.id = s.account_id
      order by s.created_at desc, s.period_end desc nulls last, a.name, s.id`,
  );
  return camelRows<StatementListItem>(rows);
}
