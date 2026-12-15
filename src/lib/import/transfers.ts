/**
 * Transfer matching: an Investec (current account) outflow and an Amex (credit card) inflow of the same amount are one
 * card repayment, never spend. Rules:
 *  - equal absolute amount, opposite sign, one account of kind 'current' and one of kind 'credit_card';
 *  - posted dates within TRANSFER_WINDOW_DAYS (a fixed constant, deliberately not a setting);
 *  - a pair is made only when the match is UNIQUE from both sides. Several candidates, or a card payment with no
 *    counterpart, are left unmatched and queued in review_queue with reason 'possible_transfer' (never guessed).
 * Only lines of statements that are reconciled/approved/posted (or the one being matched) can be counterparts.
 */
import type { Db } from '@/lib/db/types';

export const TRANSFER_WINDOW_DAYS = 7;
export const POSSIBLE_TRANSFER = 'possible_transfer';

interface Cand { id: string }

const COUNTERPART_SQL = `
  select t.id
    from transactions t
    join accounts a on a.id = t.account_id
    join statements s on s.id = t.statement_id
   where t.id <> $1
     and a.kind = $2
     and t.amount_pence = $3
     and not t.is_transfer and t.transfer_pair_id is null
     and abs(t.posted_on - $4::date) <= ${TRANSFER_WINDOW_DAYS}
     and (t.statement_id = $5 or s.status in ('reconciled', 'approved', 'posted'))
     and t.status in ('staged', 'posted')`;

export interface TransferSummary { paired: number; queued: number }

async function queue(db: Db, transactionId: string): Promise<boolean> {
  const exists = await db.maybeOne(
    'select id from review_queue where transaction_id = $1 and reason = $2 and resolved_at is null',
    [transactionId, POSSIBLE_TRANSFER],
  );
  if (exists) return false;
  await db.query('insert into review_queue (transaction_id, reason) values ($1, $2)', [transactionId, POSSIBLE_TRANSFER]);
  return true;
}

interface Side { id: string; amount_pence: number; posted_on: string; kind: string }

async function candidatesFor(db: Db, t: Side, statementId: string): Promise<Cand[]> {
  const otherKind = t.kind === 'current' ? 'credit_card' : 'current';
  return db.query<Cand>(COUNTERPART_SQL, [t.id, otherKind, -t.amount_pence, t.posted_on, statementId]);
}

/** Match the lines of one statement against the other account's lines. Safe to run repeatedly. */
export async function matchTransfers(db: Db, statementId: string): Promise<TransferSummary> {
  const mine = await db.query<Side>(
    `select t.id, t.amount_pence, t.posted_on, a.kind
       from transactions t join accounts a on a.id = t.account_id
      where t.statement_id = $1 and not t.is_transfer and t.transfer_pair_id is null
        and ((a.kind = 'current' and t.amount_pence < 0) or (a.kind = 'credit_card' and t.amount_pence > 0))
      order by t.source_line_no, t.id`,
    [statementId],
  );
  let paired = 0;
  let queued = 0;
  for (const t of mine) {
    // Earlier iterations may already have paired this line.
    if (!(await db.maybeOne('select 1 as x from transactions where id = $1 and transfer_pair_id is null', [t.id]))) continue;
    const cands = await candidatesFor(db, t, statementId);
    if (cands.length === 1) {
      const other = await db.one<Side>(
        `select t.id, t.amount_pence, t.posted_on, a.kind from transactions t join accounts a on a.id = t.account_id where t.id = $1`,
        [cands[0].id],
      );
      const reverse = await candidatesFor(db, other, statementId);
      if (reverse.length === 1 && reverse[0].id === t.id) {
        const pair = await db.one<{ id: string }>('select gen_random_uuid() as id');
        await db.query('update transactions set is_transfer = true, transfer_pair_id = $1 where id = any($2::uuid[])', [pair.id, [t.id, other.id]]);
        await db.query(
          'update review_queue set resolved_at = now() where transaction_id = any($1::uuid[]) and reason = $2 and resolved_at is null',
          [[t.id, other.id], POSSIBLE_TRANSFER],
        );
        paired++;
        continue;
      }
      if (await queue(db, t.id)) queued++;
      continue;
    }
    if (cands.length > 1) {
      if (await queue(db, t.id)) queued++;
      continue;
    }
    // No counterpart: a card payment received with nothing on the current account is flagged; an unmatched outflow is not
    // (it is ordinary spend until a card inflow shows up and claims it).
    if (t.kind === 'credit_card' && (await queue(db, t.id))) queued++;
  }
  return { paired, queued };
}
