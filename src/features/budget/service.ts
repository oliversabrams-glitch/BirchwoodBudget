/**
 * Budget read models: cycle view, rollover, safe-to-spend, year plan. Everything is integer pence.
 * Unknown stays unknown (binding rule 2): a figure that cannot be derived from the data is `null` with a reason.
 */
import { addCycles, cycleById, cycleOf, lastNCycles, todayIso, type Cycle } from '@/lib/cycles';
import { getSetting } from '@/lib/data/settings';
import { getCycleStartDay } from '@/lib/data/cycle';
import { listCategories, type Category } from '@/lib/data/categories';
import type { Db } from '@/lib/db/types';
import { sumPence, type Pence } from '@/lib/money';
import { getComingUp, getOneOffWarnings, getPotsSummary, type ComingUpItem, type OneOffWarning, type PotView } from '@/features/pots/api';
import type { BudgetBucket, CycleId, IsoDate } from '@/lib/types';
import { NotImplemented } from '@/lib/types';
import { fetchActuals, firstPostedDate, isBudgetBucket, type Actuals } from './actuals';
import { listBudgetRows, resolveBudgets, type BudgetRow, type ResolvedBudget } from './budgets';
import { rolloverFromPrevious } from './rollover';

export const BUCKET_LABEL: Record<BudgetBucket, string> = { fixed: 'Fixed', non_monthly: 'Non-monthly', flexible: 'Flexible' };
export const BUCKET_ORDER: readonly BudgetBucket[] = ['fixed', 'non_monthly', 'flexible'];

interface Ctx {
  db: Db;
  startDay: number;
  asOf: IsoDate;
  current: Cycle;
  /** Top-level categories (including archived, so history still shows). */
  tops: Category[];
  topById: Map<string, Category>;
  budgetRows: BudgetRow[];
  rolloverEnabled: boolean;
  /** First cycle containing a posted, non-transfer transaction; null when the ledger is empty. */
  firstDataCycle: CycleId | null;
  actualsCache: Map<CycleId, Actuals>;
}

async function loadCtx(db: Db, asOf: IsoDate): Promise<Ctx> {
  const startDay = await getCycleStartDay(db);
  const cats = await listCategories(db, { includeArchived: true });
  const tops = cats.filter((c) => c.parentId === null && isBudgetBucket(c.bucket));
  const first = await firstPostedDate(db);
  return {
    db, startDay, asOf,
    current: cycleOf(asOf, startDay),
    tops, topById: new Map(tops.map((t) => [t.id, t])),
    budgetRows: await listBudgetRows(db),
    rolloverEnabled: await getSetting(db, 'flexible_rollover_enabled'),
    firstDataCycle: first ? cycleOf(first, startDay).id : null,
    actualsCache: new Map(),
  };
}

async function actualsFor(ctx: Ctx, cycleId: CycleId): Promise<Actuals> {
  const hit = ctx.actualsCache.get(cycleId);
  if (hit) return hit;
  const c = cycleById(cycleId, ctx.startDay);
  const a = await fetchActuals(ctx.db, c.start, c.end);
  ctx.actualsCache.set(cycleId, a);
  return a;
}

function flexTotals(ctx: Ctx, budgets: Map<string, ResolvedBudget>, actuals: Actuals): { budgetPence: Pence; actualPence: Pence; hasBudget: boolean } {
  const flex = ctx.tops.filter((t) => t.bucket === 'flexible');
  const known = flex.filter((t) => budgets.has(t.id));
  return {
    budgetPence: sumPence(known.map((t) => budgets.get(t.id)!.pence)),
    actualPence: sumPence(flex.map((t) => actuals.byCategory.get(t.id) ?? 0)),
    hasBudget: known.length > 0,
  };
}

// ---------------- rollover into a cycle ----------------

export interface RolloverInfo {
  pence: Pence;
  /** True when the previous cycle is still open, so the figure uses spend so far. */
  provisional: boolean;
  /** Null when the figure can be given; otherwise why it cannot (pence is then 0 and must not be shown as real). */
  unknownReason: string | null;
}

async function rolloverInto(ctx: Ctx, cycleId: CycleId): Promise<RolloverInfo> {
  if (!ctx.rolloverEnabled) return { pence: 0, provisional: false, unknownReason: null };
  const prev = addCycles(cycleId, -1);
  if (prev > ctx.current.id) {
    return { pence: 0, provisional: false, unknownReason: `Rollover into ${cycleById(cycleId, ctx.startDay).name} depends on a cycle that has not started yet.` };
  }
  if (ctx.firstDataCycle === null || prev < ctx.firstDataCycle) return { pence: 0, provisional: false, unknownReason: null };
  const f = flexTotals(ctx, resolveBudgets(ctx.budgetRows, prev), await actualsFor(ctx, prev));
  if (!f.hasBudget) return { pence: 0, provisional: false, unknownReason: null };
  return { pence: rolloverFromPrevious(f.budgetPence, f.actualPence, true), provisional: prev >= ctx.current.id, unknownReason: null };
}

// ---------------- cycle view ----------------

export interface CategoryLine {
  categoryId: string;
  name: string;
  /** null = no budget set. */
  budgetPence: Pence | null;
  budgetSource: 'cycle' | 'plan' | null;
  /** The year-plan default for this category (what "use plan" resets to). */
  planPence: Pence | null;
  actualPence: Pence;
  /** budget - actual; null when no budget. Negative = over. */
  leftPence: Pence | null;
}

export interface BucketTable {
  bucket: BudgetBucket;
  label: string;
  lines: CategoryLine[];
  totalBudgetPence: Pence;
  totalActualPence: Pence;
  totalLeftPence: Pence;
  /** Categories in this bucket that have spend or a plan but no budget for this cycle. */
  unbudgetedCount: number;
}

export interface CycleView {
  cycle: Cycle;
  isOpen: boolean;
  isFuture: boolean;
  tables: BucketTable[];
  totalBudgetPence: Pence;
  totalActualPence: Pence;
  uncategorised: { pence: Pence; count: number };
  rollover: RolloverInfo;
  /** Flexible underspend that will roll into the next cycle (null when not derivable or rollover is off). */
  rollsIntoNext: { pence: Pence; provisional: boolean } | null;
  rolloverEnabled: boolean;
  hasAnyBudget: boolean;
}

export async function getCycleView(db: Db, cycleId: CycleId, asOf: IsoDate = todayIso()): Promise<CycleView> {
  const ctx = await loadCtx(db, asOf);
  const cycle = cycleById(cycleId, ctx.startDay);
  const budgets = resolveBudgets(ctx.budgetRows, cycleId);
  const planRows = resolveBudgets(ctx.budgetRows.filter((r) => r.kind === 'year_plan'), cycleId);
  const actuals = await actualsFor(ctx, cycleId);

  const tables: BucketTable[] = BUCKET_ORDER.map((bucket) => {
    const lines: CategoryLine[] = ctx.tops
      .filter((t) => t.bucket === bucket)
      .filter((t) => !t.archived || budgets.has(t.id) || (actuals.byCategory.get(t.id) ?? 0) !== 0)
      .map((t) => {
        const b = budgets.get(t.id) ?? null;
        const actualPence = actuals.byCategory.get(t.id) ?? 0;
        return {
          categoryId: t.id, name: t.name, budgetPence: b?.pence ?? null, budgetSource: b?.source ?? null,
          planPence: planRows.get(t.id)?.pence ?? null, actualPence, leftPence: b ? b.pence - actualPence : null,
        };
      });
    const totalBudgetPence = sumPence(lines.map((l) => l.budgetPence ?? 0));
    const totalActualPence = sumPence(lines.map((l) => l.actualPence));
    return {
      bucket, label: BUCKET_LABEL[bucket], lines, totalBudgetPence, totalActualPence,
      totalLeftPence: totalBudgetPence - totalActualPence,
      unbudgetedCount: lines.filter((l) => l.budgetPence === null).length,
    };
  });

  const isOpen = cycle.end >= asOf && cycle.start <= asOf;
  const isFuture = cycle.start > asOf;
  const rollover = await rolloverInto(ctx, cycleId);
  const next = await rolloverInto(ctx, addCycles(cycleId, 1));
  return {
    cycle, isOpen, isFuture, tables,
    totalBudgetPence: sumPence(tables.map((t) => t.totalBudgetPence)),
    totalActualPence: sumPence(tables.map((t) => t.totalActualPence)),
    uncategorised: { pence: actuals.uncategorisedPence, count: actuals.uncategorisedCount },
    rollover,
    rollsIntoNext: ctx.rolloverEnabled && next.unknownReason === null ? { pence: next.pence, provisional: next.provisional } : null,
    rolloverEnabled: ctx.rolloverEnabled,
    hasAnyBudget: budgets.size > 0,
  };
}

// ---------------- safe-to-spend ----------------

export interface SafeToSpendValue {
  cycleId: CycleId;
  /** Flexible budget for the cycle AFTER any "planned around" one-off shortfalls have been taken out of it. */
  flexibleBudgetPence: Pence;
  rolloverPence: Pence;
  uncoveredOneOffsPence: Pence;
  safeToSpendPence: Pence;
}

export type SafeToSpendDetail =
  | {
      known: true;
      value: SafeToSpendValue;
      /** Flexible budget before planned-around reductions. */
      baseFlexibleBudgetPence: Pence;
      plannedAround: { name: string; shortfallPence: Pence }[];
      uncoveredOneOffs: { name: string; shortfallPence: Pence }[];
      rolloverProvisional: boolean;
    }
  | { known: false; cycleId: CycleId; reason: string };

async function warningsOrNull(db: Db, asOf: IsoDate): Promise<OneOffWarning[] | null> {
  try {
    return await getOneOffWarnings(db, asOf);
  } catch (e) {
    if (e instanceof NotImplemented) return null;
    throw e;
  }
}

/**
 * Safe-to-spend for `cycleId` = flexible budget + rollover - uncovered one-offs (spec A.9).
 * "Planned around" one-offs are taken out of the flexible budget instead (shown reduced, named), so they are
 * not subtracted twice. Unknown (never a guess) when: no flexible budget is set, the rollover cannot be derived
 * yet, the one-off warnings are unavailable or do not reach that cycle, or any in-scope shortfall is unknown.
 */
export async function getSafeToSpendDetail(db: Db, cycleId: CycleId, asOf: IsoDate = todayIso()): Promise<SafeToSpendDetail> {
  const ctx = await loadCtx(db, asOf);
  const unknown = (reason: string): SafeToSpendDetail => ({ known: false, cycleId, reason });

  const f = flexTotals(ctx, resolveBudgets(ctx.budgetRows, cycleId), { byCategory: new Map(), uncategorisedPence: 0, uncategorisedCount: 0 });
  if (!f.hasBudget) return unknown('No flexible budget is set for this cycle.');

  const roll = await rolloverInto(ctx, cycleId);
  if (roll.unknownReason) return unknown(roll.unknownReason);

  const lead = await getSetting(db, 'oneoff_warning_lead_cycles');
  if (cycleId > addCycles(ctx.current.id, lead)) {
    return unknown(`One-off warnings only look ${lead} cycle${lead === 1 ? '' : 's'} ahead, so one-offs in this cycle are not known yet.`);
  }
  const all = await warningsOrNull(db, asOf);
  if (all === null) return unknown('One-off warnings are not available yet.');

  const inCycle = all.filter((w) => w.cycleId === cycleId && !w.covered);
  const needUnknown = inCycle.find((w) => w.shortfallPence === null);
  if (needUnknown) return unknown(`The shortfall for "${needUnknown.name}" is unknown, so safe-to-spend cannot be worked out.`);

  const planned = inCycle.filter((w) => w.planned).map((w) => ({ name: w.name, shortfallPence: w.shortfallPence as Pence }));
  const uncovered = inCycle.filter((w) => !w.planned).map((w) => ({ name: w.name, shortfallPence: w.shortfallPence as Pence }));
  const plannedTotal = sumPence(planned.map((p) => p.shortfallPence));
  const uncoveredTotal = sumPence(uncovered.map((p) => p.shortfallPence));
  const flexibleBudgetPence = f.budgetPence - plannedTotal;
  return {
    known: true,
    value: {
      cycleId, flexibleBudgetPence, rolloverPence: roll.pence, uncoveredOneOffsPence: uncoveredTotal,
      safeToSpendPence: flexibleBudgetPence + roll.pence - uncoveredTotal,
    },
    baseFlexibleBudgetPence: f.budgetPence,
    plannedAround: planned,
    uncoveredOneOffs: uncovered,
    rolloverProvisional: roll.provisional,
  };
}

// ---------------- summary for Home ----------------

export interface CycleBudgetSummaryValue {
  cycleId: CycleId;
  budgetPence: Pence;
  spentPence: Pence;
  byBucket: Record<BudgetBucket, { budgetPence: Pence; spentPence: Pence }>;
}

/** null when no budget at all is set for the cycle. */
export async function getCycleSummary(db: Db, cycleId: CycleId, asOf: IsoDate = todayIso()): Promise<CycleBudgetSummaryValue | null> {
  const v = await getCycleView(db, cycleId, asOf);
  if (!v.hasAnyBudget) return null;
  const byBucket = Object.fromEntries(
    v.tables.map((t) => [t.bucket, { budgetPence: t.totalBudgetPence, spentPence: t.totalActualPence }]),
  ) as CycleBudgetSummaryValue['byBucket'];
  return { cycleId, budgetPence: v.totalBudgetPence, spentPence: v.totalActualPence, byBucket };
}

// ---------------- year plan ----------------

export type OneOffCoverage = 'covered' | 'uncovered' | 'unknown';

export interface YearOneOff {
  label: string;
  date: IsoDate;
  cycleId: CycleId;
  amountPence: Pence | null;
  coverage: OneOffCoverage;
}

export interface YearPlanRow {
  categoryId: string;
  name: string;
  bucket: BudgetBucket;
  /** Year-plan default per cycle; null when only overrides exist. */
  perCyclePence: Pence | null;
  /** Sum of the resolved budget over the 12 plan cycles. */
  yearPence: Pence;
  /** Net spend in the last 12 closed cycles; null when fewer than 12 cycles of data exist. */
  actualPence: Pence | null;
  /** yearPence - actualPence; positive = under plan. */
  differencePence: Pence | null;
}

export interface YearPlanView {
  planCycles: CycleId[];
  perCycleTotals: { cycleId: CycleId; label: string; planPence: Pence }[];
  plannedTotalPence: Pence;
  last12Cycles: CycleId[];
  /** True only when the ledger covers all 12 cycles. */
  last12Complete: boolean;
  last12ActualPence: Pence | null;
  differencePence: Pence | null;
  differenceUnknownReason: string | null;
  rows: YearPlanRow[];
  oneOffs: YearOneOff[];
  oneOffsAvailable: boolean;
  oneOffSummary: { count: number; knownTotalPence: Pence; unknownAmountCount: number; coveredCount: number; uncoveredCount: number; unknownCoverageCount: number };
}

async function potsOrNull(db: Db, asOf: IsoDate): Promise<PotView[] | null> {
  try {
    return (await getPotsSummary(db, asOf)).pots;
  } catch (e) {
    if (e instanceof NotImplemented) return null;
    throw e;
  }
}

async function comingUpOrNull(db: Db, asOf: IsoDate, cycles: number): Promise<ComingUpItem[] | null> {
  try {
    return await getComingUp(db, asOf, cycles);
  } catch (e) {
    if (e instanceof NotImplemented) return null;
    throw e;
  }
}

/**
 * Next 12 cycles run from the current cycle. "Last 12" are the 12 most recent CLOSED cycles. Coverage of a
 * one-off: a pot (same name and due date in getPotsSummary) uses its `covered`; a one-off with no pot is never
 * covered; if the pots contract is unavailable it stays coverage unknown.
 */
export async function getYearPlan(db: Db, asOf: IsoDate = todayIso()): Promise<YearPlanView> {
  const ctx = await loadCtx(db, asOf);
  const planCycles = Array.from({ length: 12 }, (_, i) => addCycles(ctx.current.id, i));
  const lastClosed = addCycles(ctx.current.id, -1);
  const last12Cycles = lastNCycles(lastClosed, 12);
  const last12Complete = ctx.firstDataCycle !== null && ctx.firstDataCycle <= last12Cycles[0];

  const planByCycle = planCycles.map((c) => ({ cycleId: c, budgets: resolveBudgets(ctx.budgetRows, c) }));
  const perCycleTotals = planByCycle.map(({ cycleId, budgets }) => ({
    cycleId,
    label: cycleById(cycleId, ctx.startDay).name.split(' ')[0],
    planPence: sumPence(ctx.tops.filter((t) => !t.archived || budgets.has(t.id)).map((t) => budgets.get(t.id)?.pence ?? 0)),
  }));
  const plannedTotalPence = sumPence(perCycleTotals.map((p) => p.planPence));

  const actual12 = new Map<string, Pence>();
  for (const c of last12Cycles) {
    for (const [id, p] of (await actualsFor(ctx, c)).byCategory) actual12.set(id, (actual12.get(id) ?? 0) + p);
  }
  const planDefaults = new Map(ctx.budgetRows.filter((r) => r.kind === 'year_plan').map((r) => [r.categoryId, r.amountPence]));

  const rows: YearPlanRow[] = [];
  for (const bucket of BUCKET_ORDER) {
    for (const t of ctx.tops.filter((x) => x.bucket === bucket)) {
      const yearPence = sumPence(planByCycle.map((p) => p.budgets.get(t.id)?.pence ?? 0));
      const spent = actual12.get(t.id) ?? 0;
      if (!planDefaults.has(t.id) && yearPence === 0 && spent === 0) continue;
      rows.push({
        categoryId: t.id, name: t.name, bucket, perCyclePence: planDefaults.get(t.id) ?? null, yearPence,
        actualPence: last12Complete ? spent : null, differencePence: last12Complete ? yearPence - spent : null,
      });
    }
  }
  const last12ActualPence = last12Complete ? sumPence(rows.map((r) => r.actualPence ?? 0)) : null;

  // One-offs from the Lane E contract.
  const items = await comingUpOrNull(db, asOf, 12);
  const pots = await potsOrNull(db, asOf);
  const oneOffs: YearOneOff[] = (items ?? [])
    .filter((i) => i.kind === 'one_off' && !i.isTransfer)
    .map((i) => {
      // Pot-backed: the pot's own `covered`. No pot: never covered (lane E rule). Pots unavailable: unknown.
      const pot = pots?.find((x) => x.name === i.label && x.dueOn === i.date);
      const coverage: OneOffCoverage = pots === null ? 'unknown' : pot ? (pot.covered ? 'covered' : 'uncovered') : 'uncovered';
      return {
        label: i.label, date: i.date, cycleId: pot?.dueCycleId ?? cycleOf(i.date, ctx.startDay).id, amountPence: i.amountPence, coverage,
      };
    })
    .filter((o) => planCycles.includes(o.cycleId));
  const known = oneOffs.filter((o) => o.amountPence !== null);

  return {
    planCycles, perCycleTotals, plannedTotalPence, last12Cycles, last12Complete, last12ActualPence,
    differencePence: last12ActualPence === null ? null : plannedTotalPence - last12ActualPence,
    differenceUnknownReason: last12Complete ? null : 'Fewer than 12 cycles of data, so the comparison with the plan is not shown.',
    rows, oneOffs, oneOffsAvailable: items !== null,
    oneOffSummary: {
      count: oneOffs.length,
      knownTotalPence: sumPence(known.map((o) => o.amountPence as Pence)),
      unknownAmountCount: oneOffs.length - known.length,
      coveredCount: oneOffs.filter((o) => o.coverage === 'covered').length,
      uncoveredCount: oneOffs.filter((o) => o.coverage === 'uncovered').length,
      unknownCoverageCount: oneOffs.filter((o) => o.coverage === 'unknown').length,
    },
  };
}

export async function defaultCycleId(db: Db, asOf: IsoDate = todayIso()): Promise<CycleId> {
  return addCycles(cycleOf(asOf, await getCycleStartDay(db)).id, -1);
}
