/**
 * Home view-model: pure mapping from contract results to display values. No I/O, no invented figures:
 * anything missing is `null` (rendered as "Unknown") or an empty list (rendered as an empty state).
 */
import { percentOf, type Pence } from '@/lib/money';
import type { Cycle } from '@/lib/cycles';
import type { Bucket, CycleId, BudgetBucket } from '@/lib/types';
import type { CycleBudgetSummary, SafeToSpend } from '@/features/budget/api';
import type { OneOffWarning } from '@/features/pots/api';
import type { Pointer } from '@/features/insights/api';

export const BUCKETS: readonly BudgetBucket[] = ['fixed', 'non_monthly', 'flexible'];
export const BUCKET_LABEL: Record<BudgetBucket, string> = {
  fixed: 'Fixed',
  non_monthly: 'Non-monthly (pots)',
  flexible: 'Flexible',
};
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = MONTHS_LONG.map((m) => m.slice(0, 3));

export function monthLong(cycleId: CycleId): string {
  return MONTHS_LONG[Number(cycleId.slice(5, 7)) - 1] ?? cycleId;
}
export function monthShort(cycleId: CycleId): string {
  return MONTHS_SHORT[Number(cycleId.slice(5, 7)) - 1] ?? cycleId;
}
function dayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}`;
}
/** "24 Oct to 23 Nov" */
export function cycleRange(cycle: Pick<Cycle, 'start' | 'end'>): string {
  return `${dayMonth(cycle.start)} to ${dayMonth(cycle.end)}`;
}

export type Hero = {
  /** Display-only ring percentage, null when there is no budget to compare with. */
  percent: number | null;
  /** budget - spent: positive = under budget. null when unknown. */
  underPence: Pence | null;
  state: 'under' | 'over' | 'on' | 'unknown';
  spentPence: Pence | null;
  budgetPence: Pence | null;
};

export function buildHero(summary: CycleBudgetSummary | null): Hero {
  if (!summary) return { percent: null, underPence: null, state: 'unknown', spentPence: null, budgetPence: null };
  const { budgetPence, spentPence } = summary;
  const underPence = budgetPence - spentPence;
  return {
    percent: budgetPence > 0 ? percentOf(spentPence, budgetPence) : null,
    underPence,
    state: underPence > 0 ? 'under' : underPence < 0 ? 'over' : 'on',
    spentPence,
    budgetPence,
  };
}

export type BucketBar = { bucket: BudgetBucket; label: string; spentPence: Pence; budgetPence: Pence };

export function buildBucketBars(summary: CycleBudgetSummary | null): BucketBar[] {
  if (!summary) return [];
  return BUCKETS.map((bucket) => ({
    bucket,
    label: BUCKET_LABEL[bucket],
    spentPence: summary.byBucket[bucket].spentPence,
    budgetPence: summary.byBucket[bucket].budgetPence,
  }));
}

export type TrendRow = { cycleId: CycleId; bucket: Bucket; spentPence: Pence };
export type TrendColumn = {
  cycleId: CycleId;
  label: string;
  totalPence: Pence;
  byBucket: Record<BudgetBucket, Pence>;
  /** true when the contract returned no rows for this cycle (shown as an empty column, not as £0 spent). */
  noData: boolean;
};

/** One column per requested cycle (oldest first), summing only the three budgeted buckets. */
export function buildTrend(cycleIds: CycleId[], rows: TrendRow[]): TrendColumn[] {
  return cycleIds.map((cycleId) => {
    const mine = rows.filter((r) => r.cycleId === cycleId);
    const byBucket: Record<BudgetBucket, Pence> = { fixed: 0, non_monthly: 0, flexible: 0 };
    for (const r of mine) {
      if (r.bucket === 'fixed' || r.bucket === 'non_monthly' || r.bucket === 'flexible') byBucket[r.bucket] += r.spentPence;
    }
    return {
      cycleId,
      label: monthShort(cycleId),
      totalPence: byBucket.fixed + byBucket.non_monthly + byBucket.flexible,
      byBucket,
      noData: mine.length === 0,
    };
  });
}

/** Average spend over the cycles that have data; null when none do. Integer division, display only. */
export function trendAverage(cols: TrendColumn[]): { averagePence: Pence; cycles: number } | null {
  const have = cols.filter((c) => !c.noData);
  if (have.length === 0) return null;
  const total = have.reduce((a, c) => a + c.totalPence, 0);
  return { averagePence: Math.trunc(total / have.length), cycles: have.length };
}

export type WarningVm = {
  potId: string | null;
  /** Pot id for a pot, item id for a pot-less one-off: what planCycleAroundWarning takes. */
  oneOffId: string;
  cycleId: CycleId;
  title: string;
  covered: boolean;
  planned: boolean;
  shortfallPence: Pence | null;
  flexibleBeforePence: Pence | null;
  flexibleAfterPence: Pence | null;
  dueOn: string;
  amountPence: Pence;
  name: string;
  /** Uncovered and not yet planned (pot-less one-offs can be planned via oneOffId). */
  canPlan: boolean;
};

/** First warning only (the contract returns them in due order). */
export function buildWarning(warnings: OneOffWarning[]): WarningVm | null {
  const w = warnings[0];
  if (!w) return null;
  return {
    potId: w.potId,
    oneOffId: w.oneOffId,
    cycleId: w.cycleId,
    title: w.name,
    name: w.name,
    covered: w.covered,
    planned: w.planned,
    shortfallPence: w.covered ? 0 : w.shortfallPence,
    flexibleBeforePence: w.flexibleBeforePence,
    flexibleAfterPence: w.flexibleAfterPence,
    dueOn: w.dueOn,
    amountPence: w.amountPence,
    canPlan: !w.covered && !w.planned,
  };
}

export function dueLabel(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS_LONG[Number(iso.slice(5, 7)) - 1]}`;
}
export function shortDate(iso: string): string {
  return dayMonth(iso);
}

/** Top pointers, largest saving first, capped at n. Defensive: the contract should already sort. */
export function topPointers(pointers: Pointer[], n = 3): Pointer[] {
  return [...pointers].sort((a, b) => b.annualSavingPence - a.annualSavingPence).slice(0, n);
}

/** Unknown only when the summary itself is unavailable; no pots set up means £0 goes into pots. */
export function intoPots(summary: { intoPotsPerCyclePence: Pence; pots: unknown[] } | null): Pence | null {
  return summary ? summary.intoPotsPerCyclePence : null;
}
/** Unknown only when the summary itself is unavailable; no loans recorded means £0 left to repay. */
export function loansLeft(summary: { totalBalancePence: Pence; loans: unknown[] } | null): Pence | null {
  return summary ? summary.totalBalancePence : null;
}
export function safeToSpend(s: SafeToSpend | null): Pence | null {
  return s ? s.safeToSpendPence : null;
}
