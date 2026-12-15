'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Badge, Button, Money } from '@/components/ui';
import { approveAction, dismissReviewAction, rejectAction, resolveReviewAction } from './actions';
import styles from './import.module.css';

export interface CategoryOption { value: string; label: string; categoryId: string; subcategoryId: string | null }
export interface ReviewRow {
  queueId: string; reason: string; postedOn: string; description: string; amountPence: number;
  /** "categoryId|subcategoryId" of the suggestion, or '' when there is none. */
  suggested: string;
}

function ReviewLine({ row, options }: { row: ReviewRow; options: CategoryOption[] }) {
  const router = useRouter();
  const [pick, setPick] = useState(row.suggested);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const transfer = row.reason === 'possible_transfer';
  const run = (fn: () => Promise<{ ok: boolean; message: string | null }>) => start(async () => {
    const r = await fn();
    if (r.ok) router.refresh(); else setMsg(r.message);
  });
  const chosen = options.find((o) => o.value === pick);
  return (
    <div className={styles.item}>
      <div className={styles.itemText}>
        <p style={{ fontWeight: 500 }}>{row.description || '(no description printed)'}</p>
        <p className="muted">{row.postedOn} · <Money value={row.amountPence} /> · {transfer ? 'Could be a card payment (transfer)' : row.suggested ? 'Suggested category' : 'No matching rule'}</p>
        {msg ? <p role="alert" className={styles.error}>{msg}</p> : null}
      </div>
      <div className={styles.itemActions}>
        <select aria-label={`Category for ${row.description || 'this line'}`} className={styles.input} style={{ width: 'auto', maxWidth: '100%' }} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose a category...</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <Button disabled={busy || !chosen} onClick={() => run(() => resolveReviewAction(row.queueId, chosen!.categoryId, chosen!.subcategoryId))}>
          {row.suggested && pick === row.suggested ? 'Accept' : 'Save'}
        </Button>
        {transfer ? <Button variant="ghost" disabled={busy} onClick={() => run(() => dismissReviewAction(row.queueId))}>Not a transfer</Button> : null}
      </div>
    </div>
  );
}

export function ReviewPanel({ rows, options }: { rows: ReviewRow[]; options: CategoryOption[] }) {
  if (!rows.length) return <p className="muted" style={{ margin: 0 }}>Every line has a category. Nothing needs you.</p>;
  return (
    <div className={styles.col}>
      <p className="muted" style={{ margin: 0 }}><Badge tone="amber">{rows.length}</Badge> still need a category. You can approve now and finish them later, or sort them first.</p>
      {rows.map((r) => <ReviewLine key={r.queueId} row={r} options={options} />)}
    </div>
  );
}

export function ApproveBar({ statementId, overlaps, openReview }: { statementId: string; overlaps: { periodStart: string; periodEnd: string }[]; openReview: number }) {
  const router = useRouter();
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const blocked = overlaps.length > 0 && !ack;
  return (
    <div className={styles.col}>
      {overlaps.length ? (
        <div className={styles.warn} role="alert">
          <strong>Overlap.</strong> This statement overlaps one already imported for the same account ({overlaps.map((o) => `${o.periodStart} to ${o.periodEnd}`).join('; ')}). Posting both could count the same transactions twice.
          <label className={styles.check}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have checked, post it anyway</label>
        </div>
      ) : null}
      {msg ? <p role="alert" className={styles.error}>{msg}</p> : null}
      <div className={styles.actions}>
        <Button disabled={busy || blocked} onClick={() => start(async () => {
          const r = await approveAction(statementId, ack);
          if (r.ok) router.refresh(); else setMsg(r.message);
        })}>{busy ? 'Posting...' : 'Approve import'}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => start(async () => { await rejectAction(statementId); router.push('/import'); })}>Reject this import</Button>
        {openReview ? <span className="muted">{openReview} uncategorised line(s) will stay in the review queue.</span> : null}
      </div>
    </div>
  );
}

export function RejectButton({ statementId }: { statementId: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return <Button variant="ghost" disabled={busy} onClick={() => start(async () => { await rejectAction(statementId); router.push('/import'); })}>Discard this import</Button>;
}
