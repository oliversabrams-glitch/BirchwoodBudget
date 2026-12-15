/** Subscriptions repository: detection, listing, cancel flow. All SQL is parameterised; money is integer pence. */
import { addDays, cycleOf, todayIso } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { sumPence, type Pence } from '@/lib/money';
import type { CycleId, IsoDate } from '@/lib/types';
import { buildCancelPlan, type CancelPlan } from './cancel';
import {
  annualCostPence, CADENCE_RULES, detectCadence, monthlyCostPence, priceRises, type Cadence, type Charge,
} from './cadence';
import { normaliseMerchant } from './normalise';

export type SubscriptionStatus = 'active' | 'cancel_requested' | 'cancelled' | 'stopped' | 'ignored';
export type SubscriptionCadence = Cadence | 'unknown';

export type SubscriptionFlag =
  | { kind: 'price_rise'; fromPence: Pence; toPence: Pence; since: IsoDate | null; txIds: string[] }
  | { kind: 'duplicate'; reason: 'two_accounts' | 'twice_in_cycle'; txIds: string[] }
  | { kind: 'new' }
  | { kind: 'charge_after_cancel'; postedOn: IsoDate | null; txIds: string[] };

export interface Subscription {
  id: string;
  merchant: string;
  accountId: string | null;
  accountName: string | null;
  accountLast4: string | null;
  cadence: SubscriptionCadence;
  lastAmountPence: Pence | null;
  firstSeenOn: IsoDate | null;
  lastSeenOn: IsoDate | null;
  status: SubscriptionStatus;
  cancelRequestedOn: IsoDate | null;
  /** null when the cadence or amount is unknown (never guessed). */
  annualPence: Pence | null;
  monthlyPence: Pence | null;
  monthlyExact: boolean;
  flags: SubscriptionFlag[];
}

export interface SubscriptionTotals {
  annualPence: Pence;
  monthlyPence: Pence;
  /** False when the monthly figure is annual / 12 rounded (display only). */
  monthlyExact: boolean;
  /** Subscriptions counted (active or cancel requested, with a known cost). */
  counted: number;
  /** Live subscriptions whose cost could not be worked out. */
  unknownCount: number;
}

const LIVE: SubscriptionStatus[] = ['active', 'cancel_requested'];
const asNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Posted money out in any spending bucket. Excludes transfers, income, loan payments and pot contributions; other noise is Ignored by the user. */
async function loadCharges(db: Db): Promise<{ id: string; accountId: string; postedOn: IsoDate; amountPence: Pence; merchant: string; key: string }[]> {
  const rows = await db.query<{ id: string; account_id: string; posted_on: string; amount_pence: number; merchant: string | null; raw_description: string }>(
    `select t.id, t.account_id, t.posted_on, t.amount_pence, t.merchant, t.raw_description
       from transactions t left join categories c on c.id = t.category_id
      where t.status = 'posted' and not t.is_transfer and t.amount_pence < 0
        and coalesce(c.bucket, 'flexible') not in ('income', 'transfer')
        and not exists (select 1 from loan_payments lp where lp.transaction_id = t.id)
        and not exists (select 1 from pot_contributions pc where pc.transaction_id = t.id)
      order by t.posted_on, t.id`,
  );
  return rows
    .map((r) => {
      const name = (r.merchant ?? r.raw_description).trim();
      return { id: r.id, accountId: r.account_id, postedOn: r.posted_on, amountPence: -Number(r.amount_pence), merchant: name, key: normaliseMerchant(name) };
    })
    .filter((r) => r.key !== '');
}

async function latestImportedCycle(db: Db): Promise<CycleId | null> {
  const r = await db.maybeOne<{ d: string | null }>(`select max(posted_on) as d from transactions where status = 'posted'`);
  if (!r?.d) return null;
  return cycleOf(r.d, await getCycleStartDay(db)).id;
}

async function addEventOnce(db: Db, subscriptionId: string, kind: string, transactionId: string | null, detail: object): Promise<void> {
  const exists = await db.maybeOne<{ n: number }>(
    `select count(*)::int as n from subscription_events where subscription_id = $1 and kind = $2 and transaction_id is not distinct from $3::uuid`,
    [subscriptionId, kind, transactionId],
  );
  if (exists && exists.n > 0) return;
  await db.query(`insert into subscription_events (subscription_id, kind, transaction_id, detail) values ($1, $2, $3, $4::jsonb)`, [
    subscriptionId, kind, transactionId, JSON.stringify(detail),
  ]);
}

export interface Candidate {
  key: string;
  merchant: string;
  accountId: string;
  det: NonNullable<ReturnType<typeof detectCadence>>;
}

/** Recurring merchant+account groups found in the posted ledger (read only). */
export async function detectCandidates(db: Db): Promise<Candidate[]> {
  const groups = new Map<string, Awaited<ReturnType<typeof loadCharges>>>();
  for (const c of await loadCharges(db)) {
    const g = `${c.key}|${c.accountId}`;
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  const out: Candidate[] = [];
  for (const group of groups.values()) {
    const det = detectCadence(group.map((c) => ({ id: c.id, postedOn: c.postedOn, amountPence: c.amountPence })));
    if (det) out.push({ key: group[0].key, merchant: group[0].merchant, accountId: group[0].accountId, det });
  }
  return out;
}

/** Re-detect recurring charges across both accounts. Idempotent: re-running changes nothing. */
export async function detectSubscriptionsImpl(db: Db): Promise<void> {
  await db.tx(async (tx) => {
    const startDay = await getCycleStartDay(tx);
    const minRise = await getSetting(tx, 'subscription_price_rise_min_pence');
    const latest = await latestImportedCycle(tx);
    const candidates = await detectCandidates(tx);
    const existing = await tx.query<{ id: string; merchant: string; account_id: string | null; status: SubscriptionStatus; first_seen_on: string | null }>(
      'select id, merchant, account_id, status, first_seen_on from subscriptions',
    );
    const byKey = new Map(existing.map((s) => [`${normaliseMerchant(s.merchant)}|${s.account_id}`, s]));

    for (const { key, merchant, accountId, det } of candidates) {
      const row = byKey.get(`${key}|${accountId}`);
      if (row && !LIVE.includes(row.status)) continue; // stopped / cancelled / ignored stay as the user left them
      let id: string;
      if (row) {
        id = row.id;
        const first = row.first_seen_on && row.first_seen_on < det.firstSeenOn ? row.first_seen_on : det.firstSeenOn;
        await tx.query(
          `update subscriptions set cadence = $2, last_amount_pence = $3, first_seen_on = $4, last_seen_on = $5 where id = $1`,
          [id, det.cadence, det.lastAmountPence, first, det.lastSeenOn],
        );
      } else {
        const r = await tx.one<{ id: string }>(
          `insert into subscriptions (merchant, account_id, cadence, last_amount_pence, first_seen_on, last_seen_on, status)
           values ($1, $2, $3, $4, $5, $6, 'active') returning id`,
          [merchant, accountId, det.cadence, det.lastAmountPence, det.firstSeenOn, det.lastSeenOn],
        );
        id = r.id;
        await addEventOnce(tx, id, 'detected', det.leads[0].id, { cadence: det.cadence });
        if (latest && cycleOf(det.firstSeenOn, startDay).id === latest) await addEventOnce(tx, id, 'new', det.leads[0].id, { cycleId: latest });
      }
      for (const r of priceRises(det.leads, minRise)) {
        await addEventOnce(tx, id, 'price_rise', r.charge.id, { fromPence: r.fromPence, toPence: r.toPence, risePence: r.risePence });
      }
      // Extra charges within the same billing event are duplicates; a cycle with 2+ charges for a non-weekly sub too.
      if (det.cadence !== 'weekly') {
        for (const x of det.extras) {
          await addEventOnce(tx, id, 'duplicate', x.charge.id, { cycleId: cycleOf(x.charge.postedOn, startDay).id, firstChargeId: x.lead.id });
        }
      }
    }
  });
}

interface SubRow {
  id: string; merchant: string; account_id: string | null; account_name: string | null; mask_last4: string | null; cadence: SubscriptionCadence;
  last_amount_pence: number | null; first_seen_on: string | null; last_seen_on: string | null; status: SubscriptionStatus;
  cancel_requested_on: string | null;
}
interface EventRow { subscription_id: string; kind: string; transaction_id: string | null; detail: Record<string, unknown>; posted_on: string | null }

/** All subscriptions with derived costs and flags, biggest annual cost first. */
export async function listSubscriptions(db: Db): Promise<Subscription[]> {
  const startDay = await getCycleStartDay(db);
  const minRise = Math.max(1, await getSetting(db, 'subscription_price_rise_min_pence'));
  const latest = await latestImportedCycle(db);
  const subs = await db.query<SubRow>(
    `select s.id, s.merchant, s.account_id, a.name as account_name, a.mask_last4, s.cadence, s.last_amount_pence, s.first_seen_on,
            s.last_seen_on, s.status, s.cancel_requested_on
       from subscriptions s left join accounts a on a.id = s.account_id`,
  );
  const events = await db.query<EventRow>(
    `select e.subscription_id, e.kind, e.transaction_id, e.detail, t.posted_on
       from subscription_events e left join transactions t on t.id = e.transaction_id
      order by t.posted_on nulls first, e.created_at`,
  );
  const evBySub = new Map<string, EventRow[]>();
  for (const e of events) evBySub.set(e.subscription_id, [...(evBySub.get(e.subscription_id) ?? []), e]);

  const live = subs.filter((s) => LIVE.includes(s.status));
  const accountsByMerchant = new Map<string, Set<string>>();
  for (const s of live) {
    const k = normaliseMerchant(s.merchant);
    accountsByMerchant.set(k, new Set([...(accountsByMerchant.get(k) ?? []), s.account_id ?? '']));
  }

  const out = subs.map((s): Subscription => {
    const amount = asNum(s.last_amount_pence);
    const known = s.cadence !== 'unknown' && amount !== null;
    const annual = known ? annualCostPence(s.cadence as Cadence, amount) : null;
    const monthly = known ? monthlyCostPence(s.cadence as Cadence, amount) : null;
    const flags: SubscriptionFlag[] = [];
    const evs = evBySub.get(s.id) ?? [];
    if (LIVE.includes(s.status)) {
      const rises = evs.filter((e) => e.kind === 'price_rise' && e.detail && Number(e.detail.toPence) - Number(e.detail.fromPence) >= minRise);
      const rise = rises[rises.length - 1];
      if (rise && amount !== null && amount >= Number(rise.detail.toPence)) {
        flags.push({ kind: 'price_rise', fromPence: Number(rise.detail.fromPence), toPence: Number(rise.detail.toPence), since: rise.posted_on, txIds: rise.transaction_id ? [rise.transaction_id] : [] });
      }
      const dupTx = evs
        .filter((e) => e.kind === 'duplicate' && e.posted_on && latest && cycleOf(e.posted_on, startDay).id === latest)
        .map((e) => e.transaction_id)
        .filter((x): x is string => !!x);
      const accts = accountsByMerchant.get(normaliseMerchant(s.merchant));
      if (dupTx.length > 0) flags.push({ kind: 'duplicate', reason: 'twice_in_cycle', txIds: dupTx });
      else if (accts && accts.size > 1) flags.push({ kind: 'duplicate', reason: 'two_accounts', txIds: [] });
      if (s.status === 'active' && s.first_seen_on && latest && cycleOf(s.first_seen_on, startDay).id === latest) flags.push({ kind: 'new' });
    }
    if (s.status === 'cancel_requested') {
      const seen = evs.filter((e) => e.kind === 'charge_seen_after_cancel');
      if (seen.length > 0) {
        flags.push({ kind: 'charge_after_cancel', postedOn: seen[seen.length - 1].posted_on, txIds: seen.map((e) => e.transaction_id).filter((x): x is string => !!x) });
      }
    }
    return {
      id: s.id, merchant: s.merchant, accountId: s.account_id, accountName: s.account_name, accountLast4: s.mask_last4,
      cadence: s.cadence, lastAmountPence: amount, firstSeenOn: s.first_seen_on, lastSeenOn: s.last_seen_on, status: s.status,
      cancelRequestedOn: s.cancel_requested_on, annualPence: annual, monthlyPence: monthly?.pence ?? null, monthlyExact: monthly?.exact ?? true, flags,
    };
  });
  return out.sort((a, b) => (b.annualPence ?? -1) - (a.annualPence ?? -1) || a.merchant.localeCompare(b.merchant));
}

export function subscriptionTotals(subs: Subscription[]): SubscriptionTotals {
  const live = subs.filter((s) => LIVE.includes(s.status));
  const known = live.filter((s) => s.annualPence !== null);
  const annualPence = sumPence(known.map((s) => s.annualPence as Pence));
  return {
    annualPence,
    monthlyPence: Math.floor((annualPence * 2 + 12) / 24),
    monthlyExact: annualPence % 12 === 0,
    counted: known.length,
    unknownCount: live.length - known.length,
  };
}

/** Steps and draft message for a subscription (built from the user's own data; see cancel.ts). */
export function cancelPlanFor(s: Subscription): CancelPlan {
  return buildCancelPlan({
    merchant: s.merchant, accountName: s.accountName, accountLast4: s.accountLast4, lastChargeOn: s.lastSeenOn, lastAmountPence: s.lastAmountPence,
  });
}

/** Mark a subscription "cancel requested" (the user does the cancelling) and return the prepared steps and draft. */
export async function requestCancel(db: Db, subscriptionId: string, today: IsoDate = todayIso()): Promise<CancelPlan> {
  return db.tx(async (tx) => {
    const s = (await listSubscriptions(tx)).find((x) => x.id === subscriptionId);
    if (!s) throw new Error('Subscription not found');
    const plan = cancelPlanFor(s);
    if (s.status === 'active') {
      await tx.query(`update subscriptions set status = 'cancel_requested', cancel_requested_on = $2, cancel_steps = $3 where id = $1`, [
        subscriptionId, today, plan.steps.join('\n'),
      ]);
      await tx.query(`insert into subscription_events (subscription_id, kind, detail) values ($1, 'cancel_requested', $2::jsonb)`, [
        subscriptionId, JSON.stringify({ on: today }),
      ]);
    } else if (s.status !== 'cancel_requested') {
      throw new Error(`Cannot request cancellation of a ${s.status} subscription`);
    }
    return plan;
  });
}

/**
 * After an import is posted: for each cancel-requested subscription on that statement's account, was it charged on or
 * after the request date (flag it), or has a full cadence period passed with no charge (confirmed stopped)?
 * A subscription with an unknown cadence is never marked stopped (nothing to measure the period by).
 */
export async function checkCancelledAfterImportImpl(db: Db, statementId: string): Promise<void> {
  await db.tx(async (tx) => {
    const st = await tx.maybeOne<{ account_id: string; period_end: string }>('select account_id, period_end from statements where id = $1', [statementId]);
    if (!st) throw new Error('Statement not found');
    const subs = await tx.query<{ id: string; merchant: string; account_id: string | null; cadence: SubscriptionCadence; cancel_requested_on: string | null }>(
      `select id, merchant, account_id, cadence, cancel_requested_on from subscriptions
        where status = 'cancel_requested' and cancel_requested_on is not null and (account_id is null or account_id = $1)`,
      [st.account_id],
    );
    if (subs.length === 0) return;
    const all = (await loadChargesForAccount(tx, st.account_id));
    for (const s of subs) {
      const key = normaliseMerchant(s.merchant);
      const mine = all.filter((c) => c.key === key);
      const after = mine.filter((c) => c.postedOn >= (s.cancel_requested_on as string));
      const inThis = after.filter((c) => c.statementId === statementId);
      for (const c of inThis) {
        await addEventOnce(tx, s.id, 'charge_seen_after_cancel', c.id, { postedOn: c.postedOn, amountPence: c.amountPence, statementId });
      }
      if (after.length > 0 || s.cadence === 'unknown') continue;
      const lastCharge = mine.length ? mine[mine.length - 1].postedOn : null;
      const ref = lastCharge && lastCharge > (s.cancel_requested_on as string) ? lastCharge : (s.cancel_requested_on as string);
      const due = addDays(ref, CADENCE_RULES[s.cadence as Cadence].maxGap);
      if (st.period_end >= due) {
        await tx.query(`update subscriptions set status = 'stopped' where id = $1`, [s.id]);
        await addEventOnce(tx, s.id, 'confirmed_stopped', null, { statementId, periodEnd: st.period_end, checkedFrom: ref });
      }
    }
  });
}

async function loadChargesForAccount(db: Db, accountId: string): Promise<(Charge & { key: string; statementId: string })[]> {
  const rows = await db.query<{ id: string; statement_id: string; posted_on: string; amount_pence: number; merchant: string | null; raw_description: string }>(
    `select id, statement_id, posted_on, amount_pence, merchant, raw_description from transactions
      where account_id = $1 and status = 'posted' and not is_transfer and amount_pence < 0 order by posted_on, id`,
    [accountId],
  );
  return rows.map((r) => ({
    id: r.id, statementId: r.statement_id, postedOn: r.posted_on, amountPence: -Number(r.amount_pence), key: normaliseMerchant(r.merchant ?? r.raw_description),
  }));
}

/**
 * Ignore (or restore) a subscription row. Ignored rows are left out of totals, flags and pointers and are never
 * resurrected by detection. The audit entry goes to import_audit (free-text event) because subscription_events has a
 * closed list of kinds and migrations are additive-only.
 */
export async function setSubscriptionIgnored(db: Db, subscriptionId: string, ignored: boolean): Promise<void> {
  await db.tx(async (tx) => {
    const r = await tx.maybeOne<{ status: SubscriptionStatus }>('select status from subscriptions where id = $1', [subscriptionId]);
    if (!r) throw new Error('Subscription not found');
    if (ignored) {
      if (r.status !== 'active') throw new Error(`Cannot ignore a ${r.status} subscription`);
    } else if (r.status !== 'ignored') return;
    await tx.query('update subscriptions set status = $2 where id = $1', [subscriptionId, ignored ? 'ignored' : 'active']);
    await tx.query(`insert into import_audit (event, detail) values ($1, $2::jsonb)`, [
      ignored ? 'subscription_ignored' : 'subscription_unignored', JSON.stringify({ subscriptionId }),
    ]);
  });
}
