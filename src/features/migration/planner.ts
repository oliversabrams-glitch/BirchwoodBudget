/**
 * Old "Monthly Planner" tab (CSV) -> `budgets` (kind 'cycle').
 *
 * Layout learned from the old board's reader: column 0 = row name, column 1 = type, columns 2..13 = the twelve
 * month columns April..March; section rows containing INCOME / EXPENSES; TOTAL rows; category header rows with no
 * type and no amounts. Anything else is rejected, never guessed.
 *
 * ASSUMPTION (flagged, explicit): a month column is mapped to the budget cycle that ENDS in that calendar month.
 * The first (April) column's calendar year must be given by the caller (`firstYear`).
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import { loadCategoryLookup } from './categories';
import { parseCsv } from './csv';
import { emptyReport, reject, skip, type ImportReport } from './report';
import { moneyCell } from './values';

export const PLANNER_MONTHS = ['April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March'] as const;
const FIRST_MONTH_COL = 2;
const LAST_MONTH_COL = FIRST_MONTH_COL + PLANNER_MONTHS.length - 1; // 13

export interface PlannerOptions {
  /** Calendar year of the April column (e.g. 2026 means April 2026 .. March 2027). */
  firstYear: number;
  /** Opt in to ignoring columns after the twelve months (e.g. a total column). Reported, never read. */
  ignoreExtraColumns?: boolean;
}

export interface BudgetWrite {
  categoryId: string;
  cycleId: string;
  amountPence: Pence;
  line: number;
}

const matchesMonth = (cell: string, month: string): boolean => {
  const c = cell.trim().toLowerCase();
  const m = month.toLowerCase();
  return c === m || (c.length === 3 && m.startsWith(c));
};

export function cycleIdForMonthColumn(index: number, firstYear: number): string {
  const calendarMonth = ((index + 3) % 12) + 1; // index 0 = April = 4
  const year = index <= 8 ? firstYear : firstYear + 1; // April..December, then January..March
  return `${year}-${String(calendarMonth).padStart(2, '0')}`;
}

export async function planPlanner(db: Db, csvText: string, opts: PlannerOptions): Promise<{ report: ImportReport; writes: BudgetWrite[] }> {
  const fail = (m: string) => ({ report: reject(m), writes: [] as BudgetWrite[] });
  if (!Number.isInteger(opts.firstYear) || opts.firstYear < 2000 || opts.firstYear > 2100) {
    return fail('--first-year must be the calendar year of the April column, e.g. 2026');
  }
  let rows: string[][];
  try {
    rows = parseCsv(csvText);
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'unreadable CSV');
  }
  const headerIdx = rows.slice(0, 4).findIndex((r) => PLANNER_MONTHS.every((m, i) => matchesMonth(r[FIRST_MONTH_COL + i] ?? '', m)));
  if (headerIdx < 0) {
    return fail(`planner header not found: expected the twelve month names (${PLANNER_MONTHS[0]} to ${PLANNER_MONTHS[11]}) in columns C to N within the first four rows`);
  }
  const header = rows[headerIdx];
  const extraCols = header.map((c, i) => (i > LAST_MONTH_COL && c.trim() !== '' ? i : -1)).filter((i) => i >= 0);
  if (extraCols.length && !opts.ignoreExtraColumns) {
    return fail(`unknown column(s) after the month columns (column numbers ${extraCols.map((i) => i + 1).join(', ')}). Delete them from the CSV, or re-run with --ignore-extra-columns to ignore them`);
  }

  const report = emptyReport();
  if (extraCols.length) report.notes.push(`ignored ${extraCols.length} extra column(s) (you asked for this)`);
  const cats = await loadCategoryLookup(db);
  const writes: BudgetWrite[] = [];
  let section: 'income' | 'expense' | '' = '';
  const seen = new Set<string>();

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const name = (r[0] ?? '').trim();
    if (!name) continue;
    const upper = name.toUpperCase();
    if (upper.includes('INCOME')) { section = 'income'; continue; }
    if (upper.includes('EXPENSES')) { section = 'expense'; continue; }
    if (upper.startsWith('TOTAL')) continue;
    const cells = PLANNER_MONTHS.map((_, j) => r[FIRST_MONTH_COL + j] ?? '');
    if (!(r[1] ?? '').trim() && cells.every((c) => c.trim() === '' || moneyCell(c) === 0)) continue; // category header row
    if (section !== 'expense') { skip(report, section === 'income' ? 'income_row_not_budgeted' : 'row_outside_a_section', line); continue; }

    const cat = cats.find(name);
    if (cat === 'none') { skip(report, 'no_category_with_that_name', line); continue; }
    if (cat === 'ambiguous') { skip(report, 'ambiguous_category', line); continue; }
    if (seen.has(cat)) { skip(report, 'category_appears_twice', line); continue; }
    seen.add(cat);

    const parsed = cells.map((c) => moneyCell(c));
    if (parsed.some((p) => p === null)) { skip(report, 'unreadable_amount', line); continue; }
    parsed.forEach((p, j) => {
      if (p !== 'blank' && p !== null) writes.push({ categoryId: cat, cycleId: cycleIdForMonthColumn(j, opts.firstYear), amountPence: p, line });
    });
  }

  // Never overwrite an existing budget (history is not rewritten): drop those and count them.
  const existing = await db.query<{ category_id: string; cycle_id: string }>("select category_id, cycle_id from budgets where kind = 'cycle'");
  const have = new Set(existing.map((e) => `${e.category_id}|${e.cycle_id}`));
  const fresh = writes.filter((w) => {
    if (!have.has(`${w.categoryId}|${w.cycleId}`)) return true;
    skip(report, 'budget_already_present', w.line);
    return false;
  });
  report.writes.budgets = fresh.length;
  return { report, writes: fresh };
}

export async function applyPlanner(db: Db, writes: BudgetWrite[]): Promise<void> {
  await db.tx(async (tx) => {
    for (const w of writes) {
      await tx.query("insert into budgets (category_id, cycle_id, amount_pence, kind) values ($1, $2, $3, 'cycle')", [w.categoryId, w.cycleId, w.amountPence]);
    }
  });
}
