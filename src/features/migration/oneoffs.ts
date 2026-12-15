/**
 * Old "One-Offs & Instalments" tab (CSV) -> `pots` (unpaid items only).
 *
 * Layout learned from the old board's reader and its add form: column 0 description, 1 due, 2 amount, 3 paid
 * (Yes/No), 4 category, 9 notes; columns 5..8 and 10..11 unnamed. The header row is found by keyword within the
 * first four rows. A due date must be a full calendar date (dd.mm.yyyy, dd/mm/yyyy or yyyy-mm-dd): "Sep 2026" or
 * "TBC" has no day, so the item is skipped and flagged for manual entry (rule 2). An unknown amount is skipped.
 */
import type { Db } from '@/lib/db/types';
import type { Pence } from '@/lib/money';
import { loadCategoryLookup } from './categories';
import { parseCsv } from './csv';
import { emptyReport, reject, skip, type ImportReport } from './report';
import { moneyCell, normaliseName, parseOldDate } from './values';

const EXPECT: Array<[number, RegExp, string]> = [
  [0, /desc/i, 'Description'],
  [1, /due/i, 'Due'],
  [2, /amount/i, 'Amount'],
  [3, /paid/i, 'Paid'],
  [4, /categ/i, 'Category'],
  [9, /note/i, 'Notes'],
];
const KNOWN_COLS = new Set(EXPECT.map((e) => e[0]));

export interface PotWrite {
  name: string;
  targetPence: Pence;
  dueOn: string;
  categoryId: string | null;
  line: number;
}

export async function planOneOffs(db: Db, csvText: string, o: { ignoreExtraColumns?: boolean } = {}): Promise<{ report: ImportReport; writes: PotWrite[] }> {
  const fail = (m: string) => ({ report: reject(m), writes: [] as PotWrite[] });
  let rows: string[][];
  try {
    rows = parseCsv(csvText);
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'unreadable CSV');
  }
  const headerIdx = rows.slice(0, 4).findIndex((r) => EXPECT.every(([c, re]) => re.test(r[c] ?? '')));
  if (headerIdx < 0) {
    return fail(`one-offs header not found: expected columns ${EXPECT.map(([c, , n]) => `${n} (column ${c + 1})`).join(', ')} within the first four rows`);
  }
  const header = rows[headerIdx];
  const unknown = header.map((c, i) => (c.trim() !== '' && !KNOWN_COLS.has(i) ? i + 1 : -1)).filter((i) => i > 0);
  if (unknown.length && !o.ignoreExtraColumns) {
    return fail(`unknown column(s) (column numbers ${unknown.join(', ')}). Delete them from the CSV, or re-run with --ignore-extra-columns to ignore them`);
  }
  const report = emptyReport();
  if (unknown.length) report.notes.push(`ignored ${unknown.length} extra column(s) (you asked for this)`);
  const cats = await loadCategoryLookup(db);
  const existing = new Set((await db.query<{ name: string; due_on: string }>('select name, due_on from pots')).map((p) => `${normaliseName(p.name)}|${p.due_on}`));
  const writes: PotWrite[] = [];
  let uncategorised = 0;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const name = (r[0] ?? '').trim();
    if (!name) continue;
    const paid = (r[3] ?? '').trim().toLowerCase();
    if (paid === 'yes') { skip(report, 'already_paid', line); continue; }
    if (paid !== 'no' && paid !== '') { skip(report, 'unreadable_paid_flag', line); continue; }
    const amount = moneyCell(r[2] ?? '');
    if (amount === 'blank' || amount === null) { skip(report, amount === null ? 'unreadable_amount' : 'amount_unknown', line); continue; }
    if (amount < 0) { skip(report, 'negative_amount', line); continue; }
    const dueOn = parseOldDate(r[1] ?? '');
    if (!dueOn) { skip(report, 'due_date_not_a_full_date', line); continue; }
    const catText = (r[4] ?? '').trim();
    let categoryId: string | null = null;
    if (catText) {
      const c = cats.find(catText);
      if (c === 'none' || c === 'ambiguous') uncategorised++;
      else categoryId = c;
    }
    if (existing.has(`${normaliseName(name)}|${dueOn}`)) { skip(report, 'pot_already_present', line); continue; }
    existing.add(`${normaliseName(name)}|${dueOn}`);
    writes.push({ name, targetPence: amount, dueOn, categoryId, line });
  }
  if (uncategorised) report.notes.push(`${uncategorised} item(s) have a category name that matches no category; they would be created with no category`);
  report.writes.pots = writes.length;
  return { report, writes };
}

export async function applyOneOffs(db: Db, writes: PotWrite[]): Promise<void> {
  await db.tx(async (tx) => {
    for (const w of writes) {
      await tx.query('insert into pots (name, target_pence, due_on, category_id) values ($1, $2, $3, $4)', [w.name, w.targetPence, w.dueOn, w.categoryId]);
    }
  });
}
