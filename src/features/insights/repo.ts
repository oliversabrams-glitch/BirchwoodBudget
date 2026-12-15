/**
 * Insights: savings pointers with evidence. Computed from posted ledger data and the stored subscriptions, then
 * cached in the `insights` table (evidence jsonb). All money is integer pence; per-year figures are exact sums.
 */
import { cycleById, cycleOf, lastNCycles, todayIso } from '@/lib/cycles';
import { getCycleStartDay, lastClosedCycle } from '@/lib/data/cycle';
import { getSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { formatGBP, sumPence, type Pence } from '@/lib/money';
import type { CycleId, IsoDate } from '@/lib/types';
import { CADENCE_RULES, type Cadence } from '@/features/subscriptions/cadence';
import { listSubscriptions, type Subscription } from '@/features/subscriptions/repo';

export type PointerKind = 'over_budget' | 'sub_price_rise' | 'sub_duplicate' | 'sub_new' | 'sub_charge_after_cancel';
export const POINTER_KINDS: PointerKind[] = ['over_budget', 'sub_price_rise', 'sub_duplicate', 'sub_new', 'sub_charge_after_cancel'];

export interface CycleOver { cycleId: CycleId; actualPence: Pence; budgetPence: Pence; overPence: Pence }

export interface PointerDraft {
  /** Stable identity so recomputing updates in place. */
  key: string;
  kind: PointerKind;
  title: string;
  body: string;
  annualSavingPence: Pence;
  /** Query-screen link to the evidence. */
  href: string;
  evidence: { cycles?: CycleOver[]; txIds?: string[]; categoryId?: string; subscriptionId?: string };
}

export interface StoredPointer extends PointerDraft {
  id: string;
}

const q = (s: string) => encodeURIComponent(s);

/** Over-budget pointers: saving = sum over the last 12 closed cycles of (actual - budget) where it went over by more than the threshold. */
export async function overBudgetPointers(db: Db, today: IsoDate = todayIso()): Promise<PointerDraft[]> {
  const [startDay, closed, minOver, minAnnual] = [
    await getCycleStartDay(db), await lastClosedCycle(db, today),
    await getSetting(db, 'insight_overbudget_min_pence'), await getSetting(db, 'insight_min_annual_pence'),
  ];
  const cycles = lastNCycles(closed.id, 12);
  const from = cycleById(cycles[0], startDay).start;
  const cats = await db.query<{ id: string; name: string; bucket: string }>('select id, name, bucket from categories');
  const budgets = await db.query<{ category_id: string; cycle_id: string | null; amount_pence: number; kind: string }>(
    'select category_id, cycle_id, amount_pence, kind from budgets',
  );
  const spend = await db.query<{ category_id: string; posted_on: string; s: number }>(
    `select category_id, posted_on, sum(amount_pence)::bigint as s from transactions
      where status = 'posted' and not is_transfer and category_id is not null and posted_on between $1 and $2
      group by category_id, posted_on`,
    [from, closed.end],
  );
  const actual = new Map<string, Map<CycleId, Pence>>();
  for (const r of spend) {
    const c = cycleOf(r.posted_on, startDay).id;
    const m = actual.get(r.category_id) ?? new Map<CycleId, Pence>();
    m.set(c, (m.get(c) ?? 0) - Number(r.s)); // money out is negative; spend is positive, refunds net off
    actual.set(r.category_id, m);
  }
  const out: PointerDraft[] = [];
  for (const cat of cats) {
    if (cat.bucket === 'income' || cat.bucket === 'transfer') continue;
    const mine = budgets.filter((b) => b.category_id === cat.id);
    if (mine.length === 0) continue;
    const plan = mine.find((b) => b.kind === 'year_plan');
    const over: CycleOver[] = [];
    for (const cycleId of cycles) {
      const row = mine.find((b) => b.kind === 'cycle' && b.cycle_id === cycleId) ?? plan;
      if (!row) continue;
      const budgetPence = Number(row.amount_pence);
      const actualPence = actual.get(cat.id)?.get(cycleId) ?? 0;
      const overPence = actualPence - budgetPence;
      if (overPence > 0 && overPence > minOver) over.push({ cycleId, actualPence, budgetPence, overPence });
    }
    if (over.length === 0) continue;
    const saving = sumPence(over.map((o) => o.overPence));
    if (saving < minAnnual) continue;
    const worst = over.reduce((a, b) => (b.overPence > a.overPence ? b : a));
    out.push({
      key: `over_budget:${cat.id}`, kind: 'over_budget',
      title: `${cat.name} went over budget in ${over.length} of the last 12 cycles`,
      body: `Across those cycles it ran ${formatGBP(saving)} over budget in total. The biggest was ${formatGBP(worst.overPence)} over in ${cycleById(worst.cycleId, startDay).name}. Staying at budget would have saved ${formatGBP(saving)}.`,
      annualSavingPence: saving,
      href: `/query?category=${cat.id}&cycle=${worst.cycleId}`,
      evidence: { categoryId: cat.id, cycles: over },
    });
  }
  return out;
}

const perYear = (s: Subscription): number => (s.cadence === 'unknown' ? 0 : CADENCE_RULES[s.cadence as Cadence].perYear);

/** At most one pointer per subscription: the most serious flag wins so the running total never double counts. */
export function subscriptionPointers(subs: Subscription[]): PointerDraft[] {
  const out: PointerDraft[] = [];
  const twoAcct = new Map<string, Subscription[]>();
  for (const s of subs) {
    if (s.flags.some((f) => f.kind === 'duplicate' && f.reason === 'two_accounts')) {
      const k = s.merchant.toLowerCase();
      twoAcct.set(k, [...(twoAcct.get(k) ?? []), s]);
    }
  }
  for (const s of subs) {
    if (s.annualPence === null || (s.status !== 'active' && s.status !== 'cancel_requested')) continue;
    const annual = s.annualPence;
    const cost = `${formatGBP(s.lastAmountPence as Pence)} ${s.cadence === 'annual' ? 'a year' : s.cadence === 'weekly' ? 'a week' : s.cadence === 'quarterly' ? 'a quarter' : 'a month'}`;
    const after = s.flags.find((f) => f.kind === 'charge_after_cancel');
    const dup = s.flags.find((f) => f.kind === 'duplicate');
    const isNew = s.flags.find((f) => f.kind === 'new');
    const rise = s.flags.find((f) => f.kind === 'price_rise');
    const base = { evidence: { subscriptionId: s.id } };
    if (after && after.kind === 'charge_after_cancel') {
      out.push({
        key: `sub_charge_after_cancel:${s.id}`, kind: 'sub_charge_after_cancel',
        title: `${s.merchant} charged you again after you asked to cancel`, annualSavingPence: annual,
        body: `You marked ${s.merchant} as cancel requested, but a charge has come through since. Check with ${s.merchant} that the cancellation went through. Left running it costs ${formatGBP(annual)} a year.`,
        href: after.txIds.length ? `/query?tx=${after.txIds.join(',')}` : `/query?merchant=${q(s.merchant)}`,
        evidence: { ...base.evidence, txIds: after.txIds },
      });
    } else if (dup && dup.kind === 'duplicate') {
      if (dup.reason === 'two_accounts') {
        const pair = twoAcct.get(s.merchant.toLowerCase()) ?? [];
        const keep = [...pair].sort((a, b) => (a.annualPence ?? 0) - (b.annualPence ?? 0) || a.id.localeCompare(b.id))[0];
        if (keep.id !== s.id) continue; // one pointer per pair, on the cheaper copy
        out.push({
          key: `sub_duplicate:${s.id}`, kind: 'sub_duplicate', title: `${s.merchant} is charged on both accounts`, annualSavingPence: annual,
          body: `${s.merchant} appears on ${pair.length} accounts. If you only need one, dropping the cheaper one (${cost}) saves ${formatGBP(annual)} a year.`,
          href: `/query?merchant=${q(s.merchant)}`, evidence: { ...base.evidence },
        });
      } else {
        out.push({
          key: `sub_duplicate:${s.id}`, kind: 'sub_duplicate', title: `${s.merchant} was charged twice in one cycle`, annualSavingPence: annual,
          body: `${s.merchant} (${cost}) was charged more than once in the latest cycle. If that was a mistake, ask for a refund; if you hold two plans, dropping one saves ${formatGBP(annual)} a year.`,
          href: `/query?tx=${dup.txIds.join(',')}`, evidence: { ...base.evidence, txIds: dup.txIds },
        });
      }
    } else if (isNew) {
      out.push({
        key: `sub_new:${s.id}`, kind: 'sub_new', title: `${s.merchant} is new since the last import`, annualSavingPence: annual,
        body: `${s.merchant} first appeared in the latest cycle at ${cost}. If you do not need it, cancelling saves ${formatGBP(annual)} a year.`,
        href: `/query?merchant=${q(s.merchant)}`, evidence: { ...base.evidence },
      });
    } else if (rise && rise.kind === 'price_rise') {
      const extra = (rise.toPence - rise.fromPence) * perYear(s);
      out.push({
        key: `sub_price_rise:${s.id}`, kind: 'sub_price_rise', title: `${s.merchant} went up from ${formatGBP(rise.fromPence)} to ${formatGBP(rise.toPence)}`, annualSavingPence: extra,
        body: `The price rose by ${formatGBP(rise.toPence - rise.fromPence)}. At that rate it costs ${formatGBP(extra)} more a year than before. Worth checking for a cheaper plan.`,
        href: rise.txIds.length ? `/query?tx=${rise.txIds.join(',')}` : `/query?merchant=${q(s.merchant)}`, evidence: { ...base.evidence, txIds: rise.txIds },
      });
    }
  }
  return out;
}

/** Everything worth showing, largest saving first, with sub-threshold pointers hidden. */
export async function computePointers(db: Db, today: IsoDate = todayIso()): Promise<PointerDraft[]> {
  const minAnnual = await getSetting(db, 'insight_min_annual_pence');
  const all = [...(await overBudgetPointers(db, today)), ...subscriptionPointers(await listSubscriptions(db))];
  return all.filter((p) => p.annualSavingPence >= minAnnual && p.annualSavingPence > 0).sort((a, b) => b.annualSavingPence - a.annualSavingPence || a.key.localeCompare(b.key));
}

/** Writes drafts to `insights`: updates by key, inserts new, removes stale (never touches dismissed rows). `ownerId` is for seeding only. */
export async function storePointers(db: Db, drafts: PointerDraft[], ownerId: string | null = null): Promise<void> {
  await db.tx(async (tx) => {
    const rows = await tx.query<{ id: string; kind: string; key: string | null; dismissed_at: string | null }>(
      `select id, kind, evidence->>'key' as key, dismissed_at from insights where kind = any($1::text[])`, [POINTER_KINDS],
    );
    const dismissed = new Set(rows.filter((r) => r.dismissed_at).map((r) => r.key));
    const live = new Map(rows.filter((r) => !r.dismissed_at).map((r) => [r.key, r.id]));
    const keep = new Set<string>();
    for (const d of drafts) {
      if (dismissed.has(d.key)) continue;
      keep.add(d.key);
      const evidence = JSON.stringify({ ...d.evidence, key: d.key, href: d.href });
      const id = live.get(d.key);
      if (id) {
        await tx.query(`update insights set title = $2, body = $3, annual_saving_pence = $4, evidence = $5::jsonb, computed_at = now(), kind = $6 where id = $1`, [
          id, d.title, d.body, d.annualSavingPence, evidence, d.kind,
        ]);
      } else {
        await tx.query(
          `insert into insights (kind, title, body, annual_saving_pence, evidence, owner_id) values ($1, $2, $3, $4, $5::jsonb, coalesce($6::uuid, auth.uid()))`,
          [d.kind, d.title, d.body, d.annualSavingPence, evidence, ownerId],
        );
      }
    }
    for (const [key, id] of live) if (!keep.has(key as string)) await tx.query('delete from insights where id = $1', [id]);
  });
}

export async function computeInsights(db: Db, today: IsoDate = todayIso()): Promise<void> {
  await storePointers(db, await computePointers(db, today));
}

export async function listStoredPointers(db: Db): Promise<StoredPointer[]> {
  const rows = await db.query<{ id: string; kind: PointerKind; title: string; body: string | null; annual_saving_pence: number | null; evidence: Record<string, unknown> }>(
    `select id, kind, title, body, annual_saving_pence, evidence from insights
      where dismissed_at is null and kind = any($1::text[]) order by annual_saving_pence desc nulls last, title`, [POINTER_KINDS],
  );
  return rows.map((r) => {
    const { key, href, ...evidence } = r.evidence as { key: string; href: string } & PointerDraft['evidence'];
    return { id: r.id, key, kind: r.kind, title: r.title, body: r.body ?? '', annualSavingPence: Number(r.annual_saving_pence ?? 0), href, evidence };
  });
}
