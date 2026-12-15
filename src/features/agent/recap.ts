/**
 * Monthly close recap. The numbers are computed DETERMINISTICALLY from the ledger; if the agent is configured the
 * model may rephrase them into prose, but that prose is verified exactly like an Ask answer and is thrown away for
 * the plain template if anything fails to verify.
 */
import { getCycleView } from '@/features/budget/service';
import { getOneOffWarnings } from '@/features/pots/api';
import { listSubscriptions } from '@/features/subscriptions/repo';
import { queryHref } from '@/features/query/href';
import { getAgentLLM, type AgentLLM } from '@/lib/anthropic/client';
import { cycleOf, todayIso } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { formatGBP, type Pence } from '@/lib/money';
import { NotImplemented, type CycleId } from '@/lib/types';
import { FINAL_ANSWER, FINAL_ANSWER_TOOL, finalAnswerSchema } from './ask';
import { proposeRulesFromCorrections } from './proposals';
import { readOnly } from './readonly';
import { spendRows } from './tools';
import type { Fact } from './types';
import { FactBook, findUnbackedAmounts, verifyFigures } from './verify';

export interface RecapFacts {
  cycleId: CycleId;
  cycleName: string;
  start: string;
  end: string;
  /** null = no budget set for the cycle (unknown, not zero). */
  budgetPence: Pence | null;
  spentPence: Pence;
  buckets: { bucket: string; label: string; budgetPence: Pence; spentPence: Pence }[];
  overBudget: { categoryId: string; name: string; budgetPence: Pence; spentPence: Pence; overPence: Pence; transactionIds: string[] }[];
  subscriptionFlags: { merchant: string; kind: string; text: string; transactionIds: string[] }[];
  oneOffWarnings: { name: string; amountPence: Pence; dueOn: string; covered: boolean; shortfallPence: Pence | null }[];
  uncategorised: { pence: Pence; count: number };
}

async function orDefault<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof NotImplemented) return fallback;
    throw e;
  }
}

/** Pure ledger facts for one cycle. Read-only. */
export async function computeRecapFacts(db: Db, cycleId: CycleId, today = todayIso()): Promise<RecapFacts> {
  return readOnly(db, async (t) => {
    const view = await getCycleView(t, cycleId, today);
    const rows = await spendRows(t, view.cycle.start, view.cycle.end);
    const idsByCat = new Map(rows.filter((r) => r.categoryId).map((r) => [r.categoryId as string, r.ids]));
    const over = view.tables.flatMap((tb) => tb.lines)
      .filter((l) => l.budgetPence !== null && l.actualPence > l.budgetPence)
      .map((l) => ({
        categoryId: l.categoryId, name: l.name, budgetPence: l.budgetPence as Pence, spentPence: l.actualPence,
        overPence: l.actualPence - (l.budgetPence as Pence), transactionIds: idsByCat.get(l.categoryId) ?? [],
      }))
      .sort((a, b) => b.overPence - a.overPence || a.name.localeCompare(b.name))
      .slice(0, 5);
    const subs = await orDefault(listSubscriptions(t), []);
    const subFlags = subs.flatMap((s) => s.flags.map((f) => {
      const ids = 'txIds' in f ? f.txIds : [];
      const text = f.kind === 'price_rise' ? `${s.merchant} rose from ${formatGBP(f.fromPence)} to ${formatGBP(f.toPence)}`
        : f.kind === 'duplicate' ? `${s.merchant} looks duplicated (${f.reason === 'two_accounts' ? 'on two accounts' : 'charged twice this cycle'})`
        : f.kind === 'new' ? `${s.merchant} is a new subscription`
        : `${s.merchant} was charged after you asked to cancel`;
      return { merchant: s.merchant, kind: f.kind, text, transactionIds: ids };
    }));
    const warnings = await orDefault(getOneOffWarnings(t, today), []);
    return {
      cycleId, cycleName: view.cycle.name, start: view.cycle.start, end: view.cycle.end,
      budgetPence: view.hasAnyBudget ? view.totalBudgetPence : null,
      spentPence: view.totalActualPence,
      buckets: view.tables.map((tb) => ({ bucket: tb.bucket, label: tb.label, budgetPence: tb.totalBudgetPence, spentPence: tb.totalActualPence })),
      overBudget: over,
      subscriptionFlags: subFlags,
      oneOffWarnings: warnings.filter((w) => !w.covered).map((w) => ({
        name: w.name, amountPence: w.amountPence, dueOn: w.dueOn, covered: w.covered, shortfallPence: w.shortfallPence,
      })),
      uncategorised: view.uncategorised,
    };
  });
}

/** Every figure in the facts, with the rows it comes from (what the prose may cite). */
export function figuresOf(f: RecapFacts): Fact[] {
  const out: Fact[] = [{ label: `Spent, ${f.cycleName}`, pence: f.spentPence, transactionIds: [], href: queryHref({ cycle: f.cycleId }) }];
  if (f.budgetPence !== null) out.push({ label: `Budget, ${f.cycleName}`, pence: f.budgetPence, transactionIds: [] });
  if (f.budgetPence !== null) out.push({ label: `Under or over budget`, pence: f.budgetPence - f.spentPence, transactionIds: [] });
  for (const b of f.buckets) {
    out.push({ label: `${b.label} spent`, pence: b.spentPence, transactionIds: [] });
    out.push({ label: `${b.label} budget`, pence: b.budgetPence, transactionIds: [] });
  }
  for (const o of f.overBudget) {
    out.push({ label: `${o.name} spent`, pence: o.spentPence, transactionIds: o.transactionIds, href: queryHref({ category: o.categoryId, from: f.start, to: f.end }) });
    out.push({ label: `${o.name} budget`, pence: o.budgetPence, transactionIds: [] });
    out.push({ label: `${o.name} over budget`, pence: o.overPence, transactionIds: o.transactionIds });
  }
  for (const w of f.oneOffWarnings) {
    out.push({ label: `${w.name} amount`, pence: w.amountPence, transactionIds: [] });
    if (w.shortfallPence !== null) out.push({ label: `${w.name} shortfall`, pence: w.shortfallPence, transactionIds: [] });
  }
  if (f.uncategorised.count > 0) out.push({ label: 'Uncategorised spend', pence: f.uncategorised.pence, transactionIds: [] });
  return out;
}

/** The plain recap with no model involved. */
export function templateRecap(f: RecapFacts): string {
  const lines: string[] = [];
  if (f.budgetPence === null) {
    lines.push(`${f.cycleName} cycle: ${formatGBP(f.spentPence)} spent. No budget is set for this cycle, so there is nothing to compare it with.`);
  } else {
    const d = f.budgetPence - f.spentPence;
    lines.push(`${f.cycleName} cycle: ${formatGBP(f.spentPence)} spent of ${formatGBP(f.budgetPence)} budget, ${formatGBP(Math.abs(d))} ${d >= 0 ? 'under' : 'over'}.`);
    lines.push(f.buckets.map((b) => `${b.label}: ${formatGBP(b.spentPence)} of ${formatGBP(b.budgetPence)}`).join('; ') + '.');
  }
  if (f.overBudget.length) {
    lines.push(`Over budget: ${f.overBudget.map((o) => `${o.name} by ${formatGBP(o.overPence)}`).join('; ')}.`);
  } else if (f.budgetPence !== null) lines.push('No category went over its budget.');
  if (f.subscriptionFlags.length) lines.push(`Subscriptions to look at: ${f.subscriptionFlags.map((s) => s.text).join('; ')}.`);
  if (f.oneOffWarnings.length) {
    lines.push(`One-offs not covered: ${f.oneOffWarnings.map((w) => `${w.name} ${formatGBP(w.amountPence)} due ${w.dueOn}`).join('; ')}.`);
  }
  if (f.uncategorised.count > 0) lines.push(`${f.uncategorised.count} uncategorised spend rows total ${formatGBP(f.uncategorised.pence)}.`);
  return lines.join(' ');
}

/** The model's prose, only if every figure verifies and no unbacked amount appears; otherwise null (use the template). */
async function modelProse(db: Db, llm: AgentLLM, facts: RecapFacts, name: string): Promise<string | null> {
  try {
    const book = new FactBook();
    for (const k of figuresOf(facts)) book.add(k);
    const res = await llm.createMessage({
      system: `You are ${name}. Rewrite the supplied month-end facts as 3 to 5 short plain sentences. Use ONLY the figures supplied, exactly. Do not speculate or add advice that is not in the facts. Call final_answer once, listing every amount you mention in figures (pence as supplied, with the supplied transaction ids when the fact has them).`,
      messages: [{ role: 'user', content: JSON.stringify({ facts, figures: figuresOf(facts).map((k) => ({ label: k.label, pence: k.pence, transactionIds: k.transactionIds.slice(0, 60) })) }) }],
      tools: [FINAL_ANSWER_TOOL],
    });
    if (res.stop_reason !== 'tool_use') return null;
    const block = res.content.find((b) => b.type === 'tool_use' && b.name === FINAL_ANSWER);
    if (!block || block.type !== 'tool_use') return null;
    const parsed = finalAnswerSchema.safeParse(block.input);
    if (!parsed.success) return null;
    const figures = await verifyFigures(db, parsed.data.figures, book);
    if (figures.some((x) => !x.verified)) return null;
    if (findUnbackedAmounts(parsed.data.answer, figures).length > 0) return null;
    return parsed.data.answer;
  } catch {
    return null;
  }
}

export interface Recap {
  id: string;
  cycleId: CycleId;
  statementId: string | null;
  prose: string;
  source: 'template' | 'model';
  facts: RecapFacts;
  sample: boolean;
  createdAt: string;
}

/**
 * Called after each approved import (the coordinator registers it in the import post-hooks). Writes a recap for the
 * statement's cycle, and may also create (never apply) rule proposals.
 */
export async function writeCloseRecap(db: Db, statementId: string, llm: AgentLLM | null = getAgentLLM()): Promise<void> {
  const st = await db.maybeOne<{ period_end: string | null }>('select period_end from statements where id = $1', [statementId]);
  if (!st) throw new Error('Statement not found');
  if (!st.period_end) throw new Error('Statement has no period end, so its cycle is unknown');
  const cycleId = cycleOf(st.period_end, await getCycleStartDay(db)).id;
  const facts = await computeRecapFacts(db, cycleId);
  const name = await getSetting(db, 'agent_name');
  const prose = llm ? await modelProse(db, llm, facts, name) : null;
  const evidence = { transactionIds: [...new Set([...facts.overBudget.flatMap((o) => o.transactionIds), ...facts.subscriptionFlags.flatMap((s) => s.transactionIds)])] };
  await db.query(
    'insert into agent_recaps (cycle_id, statement_id, facts, prose, source, evidence) values ($1, $2, $3::jsonb, $4, $5, $6::jsonb)',
    [cycleId, statementId, JSON.stringify(facts), prose ?? templateRecap(facts), prose ? 'model' : 'template', JSON.stringify(evidence)],
  );
  await proposeRulesFromCorrections(db);
}

/** The newest recap (latest cycle first, then newest written). */
export async function latestRecap(db: Db): Promise<Recap | null> {
  const r = await db.maybeOne<{
    id: string; cycle_id: string; statement_id: string | null; prose: string; source: 'template' | 'model'; facts: RecapFacts; sample: boolean; created_at: string;
  }>('select id, cycle_id, statement_id, prose, source, facts, sample, created_at from agent_recaps order by cycle_id desc, created_at desc limit 1');
  return r ? { id: r.id, cycleId: r.cycle_id, statementId: r.statement_id, prose: r.prose, source: r.source, facts: r.facts, sample: r.sample, createdAt: r.created_at } : null;
}
