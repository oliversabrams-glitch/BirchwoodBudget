/**
 * Old "Statement Log" tab (CSV) -> `agent_proposals` of kind 'category_rule' (status 'pending'). NOTHING here is
 * ever posted to the ledger (binding rule 3): the old log is not a reconciled statement. It is only read to learn
 * which description the old board put in which category.
 *
 * Layout learned from the old board: column 0 date, 1 month, 2 description, 3 money out, 4 money in, 5 unnamed,
 * 6 category. A description becomes a proposal only when every row carrying it has the same category and that
 * category matches a category in the new app by exact name. Conflicts are skipped, never resolved by guessing.
 * Amounts are not read at all.
 */
import type { Db } from '@/lib/db/types';
import { loadCategoryLookup } from './categories';
import { parseCsv } from './csv';
import { emptyReport, reject, skip, type ImportReport } from './report';
import { normaliseName } from './values';

const EXPECT: Array<[number, RegExp, string]> = [
  [0, /date/i, 'Date'],
  [2, /desc/i, 'Description'],
  [3, /out/i, 'Out'],
  [4, /\bin\b|^in/i, 'In'],
  [6, /categ/i, 'Category'],
];
const KNOWN_COLS = new Set([0, 1, 2, 3, 4, 5, 6]);

export interface RuleProposal {
  pattern: string;
  categoryId: string;
  occurrences: number;
  line: number;
}

export async function planRuleProposals(db: Db, csvText: string, o: { ignoreExtraColumns?: boolean } = {}): Promise<{ report: ImportReport; proposals: RuleProposal[] }> {
  const fail = (m: string) => ({ report: reject(m), proposals: [] as RuleProposal[] });
  let rows: string[][];
  try {
    rows = parseCsv(csvText);
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'unreadable CSV');
  }
  const headerIdx = rows.slice(0, 4).findIndex((r) => EXPECT.every(([c, re]) => re.test(r[c] ?? '')));
  if (headerIdx < 0) {
    return fail(`transactions header not found: expected columns ${EXPECT.map(([c, , n]) => `${n} (column ${c + 1})`).join(', ')} within the first four rows`);
  }
  const unknown = rows[headerIdx].map((c, i) => (c.trim() !== '' && !KNOWN_COLS.has(i) ? i + 1 : -1)).filter((i) => i > 0);
  if (unknown.length && !o.ignoreExtraColumns) {
    return fail(`unknown column(s) (column numbers ${unknown.join(', ')}). Delete them from the CSV, or re-run with --ignore-extra-columns to ignore them`);
  }
  const report = emptyReport();
  report.notes.push('transactions are NOT imported to the ledger; they are only used to propose category rules for you to approve');
  const cats = await loadCategoryLookup(db);

  type Group = { pattern: string; category: Set<string>; count: number; line: number; unmatched: boolean; blank: boolean };
  const groups = new Map<string, Group>();
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const desc = (r[2] ?? '').trim().replace(/\s+/g, ' ');
    if (!desc) continue;
    const key = normaliseName(desc);
    const g = groups.get(key) ?? { pattern: desc, category: new Set<string>(), count: 0, line: i + 1, unmatched: false, blank: false };
    g.count++;
    const catText = (r[6] ?? '').trim();
    if (!catText) g.blank = true;
    else g.category.add(normaliseName(catText));
    groups.set(key, g);
  }

  const proposals: RuleProposal[] = [];
  const pendingExisting = await db.query<{ p: string; c: string }>(
    "select payload->>'pattern' as p, payload->>'categoryId' as c from agent_proposals where kind = 'category_rule' and status in ('pending','approved','applied')",
  );
  const rulesExisting = await db.query<{ p: string; c: string }>("select pattern as p, category_id::text as c from category_rules where match_type = 'exact'");
  const have = new Set([...pendingExisting, ...rulesExisting].map((e) => `${normaliseName(e.p ?? '')}|${e.c}`));

  for (const [key, g] of groups) {
    if (g.blank && g.category.size === 0) { skip(report, 'no_category_in_old_sheet', g.line); continue; }
    if (g.category.size > 1 || (g.blank && g.category.size === 1)) { skip(report, 'description_has_conflicting_or_missing_categories', g.line); continue; }
    const [catName] = [...g.category];
    const cat = cats.find(catName);
    if (cat === 'none') { skip(report, 'category_not_in_new_app', g.line); continue; }
    if (cat === 'ambiguous') { skip(report, 'ambiguous_category', g.line); continue; }
    if (have.has(`${key}|${cat}`)) { skip(report, 'proposal_or_rule_already_present', g.line); continue; }
    proposals.push({ pattern: g.pattern, categoryId: cat, occurrences: g.count, line: g.line });
  }
  report.writes['agent_proposals (category_rule, pending)'] = proposals.length;
  return { report, proposals };
}

export async function applyRuleProposals(db: Db, proposals: RuleProposal[]): Promise<void> {
  await db.tx(async (tx) => {
    for (const p of proposals) {
      await tx.query(
        `insert into agent_proposals (kind, payload, rationale, evidence, status)
         values ('category_rule', $1::jsonb, $2, $3::jsonb, 'pending')`,
        [
          { pattern: p.pattern, matchType: 'exact', field: 'description', categoryId: p.categoryId, source: 'learned' },
          `Learned from the old sheet: ${p.occurrences} row(s) with this description were all in the same category.`,
          { origin: 'migration:old-sheet', occurrences: p.occurrences },
        ],
      );
    }
  });
}
