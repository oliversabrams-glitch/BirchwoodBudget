/**
 * Spending history: the spend definition, the 12-cycle model and the comparison maths.
 *
 * SPEND DEFINITION (one place, used by the Spending screen and by `getBucketTotalsByCycle`):
 *  - posted ledger rows only (staged rows are not the ledger);
 *  - transfers excluded (`is_transfer`), income and 'transfer' buckets excluded;
 *  - only categories in the spending buckets (fixed, non_monthly, flexible) count;
 *  - spend = money out, as positive pence. A refund (money in, same category) nets against that category;
 *  - a row with NO category and money out is "Uncategorised" spend: shown on its own, never dropped, never guessed
 *    into a bucket. Uncategorised money IN is not spend (it could be income): it is reported separately.
 * All maths is integer pence. Averages are never stored: comparisons use integer cross-multiplication and the one
 * rounded figure (`averagePence`) is for display only.
 */
import type { Db } from '@/lib/db/types';
import type { Category } from '@/lib/data/categories';
import { cycleById, isInCycle, lastNCycles, type Cycle } from '@/lib/cycles';
import type { Pence } from '@/lib/money';
import type { BudgetBucket, CycleId, IsoDate } from '@/lib/types';

export const SPEND_BUCKETS: readonly BudgetBucket[] = ['fixed', 'non_monthly', 'flexible'];
export const HISTORY_CYCLES = 12;

/** Spend for one posting day / category / sub-category. Positive = money out. */
export interface SpendDayRow {
  postedOn: IsoDate;
  categoryId: string | null;
  subcategoryId: string | null;
  bucket: string | null;
  spentPence: Pence;
}

/** Spend rows (net, per day, category and sub-category) in an inclusive date range, per the definition above. */
export async function fetchSpendDays(db: Db, from: IsoDate, to: IsoDate): Promise<SpendDayRow[]> {
  const rows = await db.query<{
    posted_on: string; category_id: string | null; subcategory_id: string | null; bucket: string | null; spent: number;
  }>(
    `select t.posted_on, t.category_id, t.subcategory_id, c.bucket, (-sum(t.amount_pence))::bigint as spent
       from transactions t
       left join categories c on c.id = t.category_id
      where t.status = 'posted'
        and not t.is_transfer
        and t.posted_on between $1::date and $2::date
        and ((t.category_id is null and t.amount_pence < 0) or c.bucket in ('fixed', 'non_monthly', 'flexible'))
      group by t.posted_on, t.category_id, t.subcategory_id, c.bucket`,
    [from, to],
  );
  return rows.map((r) => ({
    postedOn: r.posted_on, categoryId: r.category_id, subcategoryId: r.subcategory_id, bucket: r.bucket, spentPence: Number(r.spent),
  }));
}

/** Uncategorised money IN inside the range (not counted as spend: it may be income). */
export async function fetchUncategorisedInflow(db: Db, from: IsoDate, to: IsoDate): Promise<{ pence: Pence; count: number }> {
  const r = await db.one<{ total: number; n: number }>(
    `select coalesce(sum(amount_pence), 0)::bigint as total, count(*)::int as n
       from transactions
      where status = 'posted' and not is_transfer and category_id is null and amount_pence > 0
        and posted_on between $1::date and $2::date`,
    [from, to],
  );
  return { pence: Number(r.total), count: Number(r.n) };
}

export interface SpendSub {
  /** null = spend in the category with no sub-category recorded. */
  id: string | null;
  name: string;
  perCycle: Pence[];
  totalPence: Pence;
}

export interface SpendCategory {
  /** null = the Uncategorised row. */
  id: string | null;
  name: string;
  bucket: BudgetBucket | null;
  perCycle: Pence[];
  totalPence: Pence;
  subs: SpendSub[];
}

export interface SpendHistory {
  cycles: { id: CycleId; name: string; start: IsoDate; end: IsoDate }[];
  categories: SpendCategory[];
  /** Sum of every row (categories + Uncategorised) per cycle. */
  cycleTotals: Pence[];
  /** Per cycle, spend by bucket plus uncategorised. */
  bucketTotals: Record<BudgetBucket | 'uncategorised', Pence[]>;
}

const UNCATEGORISED = 'Uncategorised';
const NO_SUB = 'No sub-category';
const zeros = (n: number): Pence[] => Array.from({ length: n }, () => 0);

/**
 * Pure: turns spend rows into the per-cycle model. `cycles` are oldest first. Rows outside every cycle are ignored.
 * `categories` should include archived ones so old spend keeps its name.
 */
export function buildSpendHistory(rows: SpendDayRow[], cycles: Cycle[], categories: Category[]): SpendHistory {
  const n = cycles.length;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const tops = categories.filter((c) => c.parentId === null && (SPEND_BUCKETS as readonly string[]).includes(c.bucket));
  const acc = new Map<string | null, { cat: SpendCategory; subs: Map<string | null, SpendSub> }>();
  const ensure = (id: string | null): { cat: SpendCategory; subs: Map<string | null, SpendSub> } => {
    let e = acc.get(id);
    if (!e) {
      const c = id === null ? undefined : byId.get(id);
      e = {
        cat: {
          id, name: id === null ? UNCATEGORISED : (c?.name ?? 'Unknown category'),
          bucket: c && (SPEND_BUCKETS as readonly string[]).includes(c.bucket) ? (c.bucket as BudgetBucket) : null,
          perCycle: zeros(n), totalPence: 0, subs: [],
        },
        subs: new Map(),
      };
      acc.set(id, e);
    }
    return e;
  };
  for (const t of tops) ensure(t.id);

  const bucketTotals: SpendHistory['bucketTotals'] = {
    fixed: zeros(n), non_monthly: zeros(n), flexible: zeros(n), uncategorised: zeros(n),
  };
  const cycleTotals = zeros(n);

  for (const r of rows) {
    const ci = cycles.findIndex((c) => isInCycle(r.postedOn, c));
    if (ci < 0) continue;
    const e = ensure(r.categoryId);
    e.cat.perCycle[ci] += r.spentPence;
    e.cat.totalPence += r.spentPence;
    cycleTotals[ci] += r.spentPence;
    bucketTotals[e.cat.bucket ?? 'uncategorised'][ci] += r.spentPence;
    if (r.categoryId !== null) {
      const sid = r.subcategoryId;
      let s = e.subs.get(sid);
      if (!s) {
        s = { id: sid, name: sid === null ? NO_SUB : (byId.get(sid)?.name ?? 'Unknown sub-category'), perCycle: zeros(n), totalPence: 0 };
        e.subs.set(sid, s);
      }
      s.perCycle[ci] += r.spentPence;
      s.totalPence += r.spentPence;
    }
  }

  const bucketRank = (b: BudgetBucket | null) => (b === null ? 3 : SPEND_BUCKETS.indexOf(b));
  const topOrder = new Map(tops.map((t, i) => [t.id, i]));
  const out: SpendCategory[] = [];
  for (const { cat, subs } of acc.values()) {
    const hasSpend = cat.perCycle.some((v) => v !== 0);
    const isArchived = cat.id !== null && byId.get(cat.id)?.archived;
    if (cat.id === null ? !hasSpend : isArchived && !hasSpend) continue;
    cat.subs = [...subs.values()]
      .filter((s) => s.perCycle.some((v) => v !== 0))
      .sort((a, b) => (a.id === null ? 1 : 0) - (b.id === null ? 1 : 0) || sortIdx(a.id, categories) - sortIdx(b.id, categories));
    out.push(cat);
  }
  out.sort((a, b) => bucketRank(a.bucket) - bucketRank(b.bucket) || (topOrder.get(a.id ?? '') ?? 1e9) - (topOrder.get(b.id ?? '') ?? 1e9));
  return { cycles: cycles.map(({ id, name, start, end }) => ({ id, name, start, end })), categories: out, cycleTotals, bucketTotals };
}

function sortIdx(id: string | null, categories: Category[]): number {
  const i = categories.findIndex((c) => c.id === id);
  return i < 0 ? 1e9 : i;
}

/** The 12 (or n) cycles ending at `lastId`, oldest first, for a start day. */
export function historyCycles(lastId: CycleId, startDay: number, n = HISTORY_CYCLES): Cycle[] {
  return lastNCycles(lastId, n).map((id) => cycleById(id, startDay));
}

/**
 * Effective budget per category per cycle: a 'cycle' row overrides the 'year_plan' default; null = no budget set.
 */
export async function fetchBudgets(db: Db, cycleIds: CycleId[]): Promise<Map<string, (Pence | null)[]>> {
  const rows = await db.query<{ category_id: string; cycle_id: string | null; kind: string; amount_pence: number }>(
    `select category_id, cycle_id, kind, amount_pence from budgets
      where kind = 'year_plan' or cycle_id = any($1::text[])`,
    [cycleIds],
  );
  const plan = new Map<string, Pence>();
  const cycle = new Map<string, Pence>();
  for (const r of rows) {
    if (r.kind === 'year_plan') plan.set(r.category_id, Number(r.amount_pence));
    else cycle.set(`${r.category_id}|${r.cycle_id}`, Number(r.amount_pence));
  }
  const out = new Map<string, (Pence | null)[]>();
  for (const id of new Set([...plan.keys(), ...[...cycle.keys()].map((k) => k.split('|')[0])])) {
    out.set(id, cycleIds.map((c) => cycle.get(`${id}|${c}`) ?? plan.get(id) ?? null));
  }
  return out;
}

// ---------- comparison maths (integer; display rounding only where named) ----------

/** The average of `totalPence` over `n` cycles, rounded to whole pence. DISPLAY ONLY. */
export function averagePence(totalPence: Pence, n = HISTORY_CYCLES): Pence {
  return Math.round(totalPence / n);
}

export type Standing = 'above' | 'below' | 'in_line' | 'unknown';

/**
 * How `valuePence` compares with the average of `totalPence` over `n` cycles. 'above'/'below' means more than
 * `tolerancePct` (default 15) away. Exact integer comparison: value*n*100 against total*(100 +/- tolerance).
 * `diffPence` and `percent` are rounded for display. Unknown when the total is not positive (no basis).
 */
export function compareToAverage(
  valuePence: Pence, totalPence: Pence, n = HISTORY_CYCLES, tolerancePct = 15,
): { standing: Standing; diffPence: Pence | null; percent: number | null } {
  if (totalPence <= 0) return { standing: 'unknown', diffPence: null, percent: null };
  const scaled = valuePence * n * 100;
  const standing: Standing =
    scaled > totalPence * (100 + tolerancePct) ? 'above' : scaled < totalPence * (100 - tolerancePct) ? 'below' : 'in_line';
  return {
    standing,
    diffPence: Math.round((valuePence * n - totalPence) / n),
    percent: Math.round(((valuePence * n - totalPence) * 100) / totalPence),
  };
}

export type Heat = 'high' | 'mid_high' | 'mid_low' | 'low' | 'none';

/** Heat band for a cell relative to its own row's average (mock-up thresholds: +15%, +5%, -5%, -15%). */
export function heatLevel(valuePence: Pence, totalPence: Pence, n = HISTORY_CYCLES): Heat {
  if (totalPence <= 0) return 'none';
  const scaled = valuePence * n * 100;
  if (scaled > totalPence * 115) return 'high';
  if (scaled > totalPence * 105) return 'mid_high';
  if (scaled < totalPence * 85) return 'low';
  if (scaled < totalPence * 95) return 'mid_low';
  return 'none';
}

/** Whole-number share of `part` in `whole`, display only. Null when there is no positive whole. */
export function sharePercent(part: Pence, whole: Pence): number | null {
  return whole > 0 ? Math.round((part * 100) / whole) : null;
}

