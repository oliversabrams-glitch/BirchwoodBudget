import Link from 'next/link';
import { Badge, Button, Card, EmptyState, Money, ScreenHeader, Table, type BadgeTone } from '@/components/ui';
import { isDemoMode } from '@/lib/config';
import { formatDate } from '@/lib/format';
import { accountLabel, listAccounts } from '@/lib/data/accounts';
import { listCategoryTree } from '@/lib/data/categories';
import { getDb } from '@/lib/db';
import { suggestColumns } from '@/lib/import/amex-csv';
import { CsvMappingForm } from './CsvMappingForm';
import styles from './import.module.css';
import {
  findOverlaps, listReviewItems, listStatements, previewCsv, type StatementListItem, type StatementStatus,
} from './pipeline';
import { ApproveBar, RejectButton, ReviewPanel, type CategoryOption } from './ReviewPanel';
import { UploadPanel } from './UploadPanel';

const STATUS: Record<StatementStatus, { label: string; tone: BadgeTone }> = {
  uploaded: { label: 'Waiting for you', tone: 'amber' },
  parsed: { label: 'Read', tone: 'blue' },
  reconciled: { label: 'Ties, not posted', tone: 'blue' },
  failed: { label: 'Does not tie', tone: 'red' },
  approved: { label: 'Approved', tone: 'blue' },
  posted: { label: 'Posted', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};

const REASONS: Record<string, string> = {
  card_section_layout_unverified: 'This statement has a card-transactions section whose layout could not be verified, so it was not read. Nothing was guessed.',
  amex_pdf_unverified: 'Amex PDF statements are not supported yet. Upload the Amex CSV export instead.',
  direction_undeterminable: 'A line could not be identified as money in or money out, so the statement was not read.',
  direction_conflict: 'The money in/out columns disagree with the running balance on a line, so the statement was not read.',
  not_investec_statement: 'This PDF does not look like an Investec statement.',
  no_text_in_pdf: 'This PDF has no readable text (it may be a scan).',
  header_mismatch: 'The column headings in this CSV differ from the saved mapping.',
  account_mismatch: 'The account number on the statement does not match the chosen account.',
};

function failureText(reason: string): string {
  const code = reason.split(':')[0];
  if (code === 'does_not_reconcile') return 'The lines do not add up to the printed closing balance.';
  return REASONS[code] ?? `The statement could not be read safely (${reason}). Nothing was guessed and nothing was posted.`;
}

function currentStep(s: StatementListItem | null, step?: string): 1 | 2 | 3 | 4 {
  if (!s) return 1;
  if (s.status === 'posted') return 4;
  if (s.status === 'reconciled' && step === 'review') return 3;
  return 2;
}

function Steps({ current }: { current: 1 | 2 | 3 | 4 }) {
  const labels = ['1 Upload', '2 Reconcile', '3 Review', '4 Posted'];
  return (
    <ol className={styles.steps} style={{ listStyle: 'none', padding: 0, margin: 0 }} aria-label="Import steps">
      {labels.map((l, i) => (
        <li key={l} aria-current={i + 1 === current ? 'step' : undefined}
          className={`${styles.step} ${i + 1 < current ? styles.stepOn : ''} ${i + 1 === current ? styles.stepCurrent : ''}`}>{l}</li>
      ))}
    </ol>
  );
}

function ReconcileCard({ s }: { s: StatementListItem }) {
  const known = s.openingBalancePence !== null && s.closingBalancePence !== null && s.computedClosingPence !== null;
  const diff = known ? s.closingBalancePence! - s.computedClosingPence! : null;
  return (
    <Card as="section" aria-label="Reconciliation" tone={s.status === 'failed' ? 'warn' : s.status === 'uploaded' ? 'default' : 'ok'}>
      <h2 style={{ fontSize: 17 }}>{s.accountName} {s.accountMaskLast4 ? `••${s.accountMaskLast4}` : '(number unknown)'} · {s.lineCount} transactions</h2>
      {known ? (
        <>
          <p className={styles.line}><span>Opening</span><Money value={s.openingBalancePence} /></p>
          <p className={styles.line}><span>+ Money in</span><Money value={s.moneyInPence} /></p>
          <p className={styles.line}><span>− Money out</span><Money value={s.moneyOutPence} /></p>
          <p className={`${styles.line} ${styles.total}`}><span>= Computed closing</span><Money value={s.computedClosingPence} /></p>
          <p className={`${styles.line} ${styles.total}`}><span>Printed closing</span><Money value={s.closingBalancePence} /></p>
          {diff === 0 && s.status !== 'failed' ? (
            <p className={styles.tie}>✓ Ties to the statement to the penny.</p>
          ) : (
            <p className={styles.gap} role="alert">
              Does not tie. {diff !== 0 && diff !== null ? <>Gap: <Money value={diff} sign="always" /> (printed minus computed). </> : null}
              {s.failureReason?.includes('first break at line') ? `A printed running balance first disagrees at ${s.failureReason.slice(s.failureReason.indexOf('first break')).replace('first break', 'the first break')}. ` : ''}
              Nothing can be posted.
            </p>
          )}
        </>
      ) : s.status === 'failed' ? (
        <p className={styles.gap} role="alert">{failureText(s.failureReason ?? 'unknown')} Nothing was posted.</p>
      ) : (
        <p className="muted" style={{ margin: 0 }}>Waiting for the column mapping and the statement balances.</p>
      )}
    </Card>
  );
}

export default async function ImportScreen({ statementId, step }: { statementId?: string; step?: string }) {
  const db = await getDb();
  const [accounts, statements, tree] = await Promise.all([listAccounts(db), listStatements(db), listCategoryTree(db)]);
  const active = statementId ? statements.find((s) => s.id === statementId) ?? null : null;
  const current = currentStep(active, step);

  const options: CategoryOption[] = tree.flatMap((c) => [
    { value: `${c.id}|`, label: c.name, categoryId: c.id, subcategoryId: null },
    ...c.children.map((k) => ({ value: `${c.id}|${k.id}`, label: `${c.name} › ${k.name}`, categoryId: c.id, subcategoryId: k.id })),
  ]);

  let body: React.ReactNode = null;
  if (!active) {
    body = (
      <Card as="section" aria-label="Upload">
        <h2 style={{ fontSize: 17, marginBottom: 12 }}>Upload a statement</h2>
        <UploadPanel accounts={accounts.map((a) => ({ id: a.id, label: accountLabel(a), institution: a.institution }))} />
      </Card>
    );
  } else if (active.status === 'uploaded' || (active.status === 'failed' && active.sourceFormat === 'amex_csv')) {
    const preview = await previewCsv(db, active.id);
    body = (
      <>
        <ReconcileCard s={active} />
        <Card as="section" aria-label="Confirm the CSV mapping">
          <h2 style={{ fontSize: 17, marginBottom: 12 }}>Confirm how to read this CSV</h2>
          {preview.detected ? (
            <CsvMappingForm
              statementId={active.id} headers={preview.detected.headers} delimiter={preview.detected.delimiter}
              suggested={suggestColumns(preview.detected.headers)}
              saved={preview.saved ? { columns: preview.saved.columns, dateFormat: preview.saved.dateFormat, chargesAre: preview.saved.chargesAre } : null}
              headersMatchSaved={preview.headersMatchSaved}
            />
          ) : (
            <p className={styles.gap} role="alert">No header row was found in this file, so it cannot be mapped.</p>
          )}
        </Card>
        <div><RejectButton statementId={active.id} /></div>
      </>
    );
  } else if (active.status === 'failed' || active.status === 'rejected') {
    body = (
      <>
        {active.status === 'rejected' ? <Card><p style={{ margin: 0 }}>This import was rejected. Nothing was posted.</p></Card> : <ReconcileCard s={active} />}
        <div className={styles.actions}>
          <Button href="/import">Upload another file</Button>
          {active.status === 'failed' ? <RejectButton statementId={active.id} /> : null}
        </div>
      </>
    );
  } else if (active.status === 'posted') {
    body = (
      <Card tone="ok" as="section" aria-label="Posted">
        <h2 style={{ fontSize: 20, color: 'var(--primary)' }}>{active.lineCount} transactions posted</h2>
        <p>The original file is stored privately as the audit trail.{active.openReviewCount ? ` ${active.openReviewCount} line(s) still need a category in the review queue.` : ''}</p>
        <div className={styles.actions}><Button href="/">See the close</Button><Button variant="ghost" href="/import">Import another</Button></div>
      </Card>
    );
  } else {
    // reconciled (or parsed/approved transitional): reconcile card, then review
    const [items, overlaps] = await Promise.all([listReviewItems(db, active.id), findOverlaps(db, active.id)]);
    body = (
      <>
        <ReconcileCard s={active} />
        {current === 2 ? (
          <div><Button href={`/import?statement=${active.id}&step=review`}>Continue to review</Button></div>
        ) : (
          <>
            <Card as="section" aria-label="Review queue">
              <h2 style={{ fontSize: 17, marginBottom: 8 }}>Review queue</h2>
              <ReviewPanel
                options={options}
                rows={items.map((i) => ({
                  queueId: i.queueId, reason: i.reason, postedOn: i.postedOn, description: i.description, amountPence: i.amountPence,
                  suggested: i.suggestedCategoryId ? `${i.suggestedCategoryId}|${i.suggestedSubcategoryId ?? ''}` : '',
                }))}
              />
            </Card>
            <ApproveBar statementId={active.id} overlaps={overlaps} openReview={items.length} />
          </>
        )}
      </>
    );
  }

  return (
    <div className="stack">
      <ScreenHeader title="Import statements" subtitle="Nothing posts to the ledger until it ties to the statement and you approve it." />
      {isDemoMode() ? <p className="muted" style={{ margin: 0 }}>Sample data: uploads in demo mode are kept in memory only and vanish on restart.</p> : null}
      <Steps current={current} />
      {body}
      <Card as="section" aria-label="Past statements">
        <h2 style={{ fontSize: 17, marginBottom: 12 }}>Statements</h2>
        {statements.length === 0 ? (
          <EmptyState title="No statements yet">Upload your first statement above.</EmptyState>
        ) : (
          <Table caption="Imported statements" minWidth={560}>
            <thead>
              <tr><th scope="col">Account</th><th scope="col">Period</th><th scope="col">Status</th><th scope="col" data-num>Lines</th><th scope="col"></th></tr>
            </thead>
            <tbody>
              {statements.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.accountName} {s.accountMaskLast4 ? `••${s.accountMaskLast4}` : ''}</th>
                  <td>{s.periodStart && s.periodEnd ? `${formatDate(s.periodStart, { year: s.periodStart.slice(0, 4) !== s.periodEnd.slice(0, 4) })} to ${formatDate(s.periodEnd)}` : 'Unknown'}</td>
                  <td><Badge tone={STATUS[s.status].tone} title={s.failureReason ?? undefined}>{STATUS[s.status].label}</Badge></td>
                  <td data-num>{s.lineCount}</td>
                  <td><Link href={`/import?statement=${s.id}${s.status === 'reconciled' ? '&step=review' : ''}`}>Open</Link></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {active && active.status !== 'posted' ? <p className="muted" style={{ margin: 0 }}><Link href="/import">Back to upload</Link></p> : null}
    </div>
  );
}
