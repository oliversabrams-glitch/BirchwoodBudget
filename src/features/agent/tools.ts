/**
 * Birch's tools. All READ-ONLY and parameterised: the model picks a tool and fills typed arguments; it never writes SQL.
 * Every tool validates its input with zod before running, runs inside a read-only transaction, returns source row ids,
 * and registers the figures it returns in the conversation's FactBook so the final answer can be verified against them.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { getCycleView } from '@/features/budget/service';
import { listStoredPointers } from '@/features/insights/repo';
import { getLoansSummary } from '@/features/loans/api';
import { getPotsSummary } from '@/features/pots/api';
import { queryHref } from '@/features/query/href';
import { listSubscriptions } from '@/features/subscriptions/repo';
import { cycleById, cycleOf, parseCycleId } from '@/lib/cycles';
import { getCycleStartDay, lastClosedCycle } from '@/lib/data/cycle';
import { listCategories } from '@/lib/data/categories';
import { listTransactions } from '@/lib/data/transactions';
import type { Db } from '@/lib/db/types';
import type { IsoDate } from '@/lib/types';
import { BUDGET_BUCKETS_SQL } from './spend-sql';
import { FactBook } from './verify';

export class ToolInputError extends Error {}

export interface ToolContext {
  book: FactBook;
  today: IsoDate;
}

export interface AgentTool {
  name: string;
  definition: Anthropic.Tool;
  /** Validates `rawInput` (throws ToolInputError), runs read-only, returns JSON-able data. */
  execute(db: Db, rawInput: unknown, ctx: ToolContext): Promise<unknown>;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cycleIdSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

type JsonProp = { type: string | string[]; description?: string; pattern?: string };
function inputSchema(props: Record<string, JsonProp>): Anthropic.Tool['input_schema'] {
  return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false };
}

function define<S extends z.ZodType>(spec: {
  name: string;
  description: string;
  schema: S;
  props: Record<string, JsonProp>;
  run: (db: Db, input: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
}): AgentTool {
  return {
    name: spec.name,
    definition: {
      name: spec.name,
      description: spec.description,
      strict: true,
      input_schema: inputSchema(spec.props),
    } as Anthropic.Tool,
    async execute(db, rawInput, ctx) {
      const parsed = spec.schema.safeParse(rawInput);
      if (!parsed.success) {
        throw new ToolInputError(`Invalid input for ${spec.name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}`);
      }
      return spec.run(db, parsed.data, ctx);
    },
  };
}

const MAX_IDS_SHOWN = 60;
const MAX_ROWS_SHOWN = 40;
const MAX_ROWS_FETCHED = 1000;

const NULLABLE_DATE: JsonProp = { type: ['string', 'null'], description: 'YYYY-MM-DD, or null for no limit' };
const NULLABLE_ID: JsonProp = { type: ['string', 'null'], description: 'An id from list_categories / the ledger, or null' };

const currentCycleTool = define({
  name: 'current_cycle',
  description: "Today's date, the current budget cycle and the last closed cycle (ids look like 2026-12 and are named by the month the cycle ends in).",
  schema: z.object({}).strict(),
  props: {},
  async run(db, _in, ctx) {
    const [startDay, closed] = await Promise.all([getCycleStartDay(db), lastClosedCycle(db, ctx.today)]);
    const current = cycleOf(ctx.today, startDay);
    return { today: ctx.today, currentCycle: current, lastClosedCycle: closed };
  },
});

const listCategoriesTool = define({
  name: 'list_categories',
  description: 'The category tree: ids, names, buckets (fixed, non_monthly, flexible) and parents. Use it to turn a category name into an id.',
  schema: z.object({}).strict(),
  props: {},
  async run(db) {
    const cats = await listCategories(db);
    return { categories: cats.map((c) => ({ id: c.id, name: c.name, bucket: c.bucket, parentId: c.parentId })) };
  },
});

const queryTransactionsTool = define({
  name: 'query_transactions',
  description:
    'Posted ledger rows matching filters (all optional, pass null to skip). Money out is negative pence. Returns up to 40 rows with ids, the total pence and count over ALL matching rows.',
  schema: z.object({
    from: isoDate.nullable(), to: isoDate.nullable(), merchantContains: z.string().max(80).nullable(),
    categoryId: uuid.nullable(), accountId: uuid.nullable(),
  }).strict(),
  props: {
    from: NULLABLE_DATE, to: NULLABLE_DATE,
    merchantContains: { type: ['string', 'null'], description: 'Case-insensitive text in the merchant or description, or null' },
    categoryId: NULLABLE_ID, accountId: NULLABLE_ID,
  },
  async run(db, i, ctx) {
    const list = await listTransactions(db, {
      status: 'posted', from: i.from ?? undefined, to: i.to ?? undefined, merchantContains: i.merchantContains ?? undefined,
      categoryIds: i.categoryId ? [i.categoryId] : undefined, accountIds: i.accountId ? [i.accountId] : undefined,
      limit: MAX_ROWS_FETCHED,
    });
    const ids = list.rows.map((r) => r.id);
    const href = queryHref({
      category: i.categoryId ?? undefined, account: i.accountId ?? undefined, merchant: i.merchantContains ?? undefined,
      from: i.from ?? undefined, to: i.to ?? undefined,
    });
    ctx.book.add({ label: `Total of ${list.count} matching transactions`, pence: list.totalPence, transactionIds: ids, href });
    // Each shown row is also a figure in its own right.
    for (const r of list.rows.slice(0, MAX_ROWS_SHOWN)) {
      ctx.book.add({ label: r.merchant ?? r.rawDescription, pence: r.amountPence, transactionIds: [r.id] });
    }
    return {
      count: list.count, totalPence: list.totalPence, rowsShown: Math.min(list.rows.length, MAX_ROWS_SHOWN),
      note: list.count > list.rows.length ? `Only the first ${list.rows.length} rows could be read; the total covers all ${list.count}.` : undefined,
      rows: list.rows.slice(0, MAX_ROWS_SHOWN).map((r) => ({
        id: r.id, postedOn: r.postedOn, merchant: r.merchant ?? r.rawDescription, amountPence: r.amountPence,
        category: r.subcategoryName ? `${r.categoryName} / ${r.subcategoryName}` : r.categoryName, isTransfer: r.isTransfer,
      })),
    };
  },
});

const spendByCategoryTool = define({
  name: 'spend_by_category',
  description:
    'Net spend per top-level category in one budget cycle, as positive pence (refunds net off; transfers excluded). Each category comes with its source transaction ids.',
  schema: z.object({ cycleId: cycleIdSchema }).strict(),
  props: { cycleId: { type: 'string', description: 'Cycle id YYYY-MM (the month the cycle ends in)' } },
  async run(db, i, ctx) {
    const startDay = await getCycleStartDay(db);
    parseCycleId(i.cycleId);
    const c = cycleById(i.cycleId, startDay);
    const rows = await spendRows(db, c.start, c.end);
    const out = rows.map((r) => {
      ctx.book.add({
        label: `${r.name} spend, ${c.name}`, pence: r.spendPence, transactionIds: r.ids,
        href: r.categoryId ? queryHref({ category: r.categoryId, from: c.start, to: c.end }) : undefined,
      });
      return {
        categoryId: r.categoryId, name: r.name, bucket: r.bucket, spendPence: r.spendPence, transactionCount: r.ids.length,
        transactionIds: r.ids.slice(0, MAX_IDS_SHOWN), moreIdsNotShown: Math.max(0, r.ids.length - MAX_IDS_SHOWN),
      };
    });
    return { cycle: c, categories: out };
  },
});

export interface SpendRow { categoryId: string | null; name: string; bucket: string | null; spendPence: number; ids: string[] }

/** Net spend and source ids per top-level category over [from, to]; same definition as the Budget lane's actuals. */
export async function spendRows(db: Db, from: IsoDate, to: IsoDate): Promise<SpendRow[]> {
  const rows = await db.query<{ top_id: string | null; name: string | null; bucket: string | null; spend: number; outflow: number; ids: string[] }>(
    `select coalesce(p.id, c.id) as top_id, coalesce(p.name, c.name) as name, coalesce(p.bucket, c.bucket) as bucket,
            (-sum(t.amount_pence))::bigint as spend,
            (-coalesce(sum(t.amount_pence) filter (where t.amount_pence < 0), 0))::bigint as outflow,
            array_agg(t.id::text order by t.posted_on, t.id) as ids
       from transactions t
       left join categories c on c.id = t.category_id
       left join categories p on p.id = c.parent_id
      where t.status = 'posted' and not t.is_transfer and t.posted_on between $1::date and $2::date
        and (c.id is null and t.amount_pence < 0 or coalesce(p.bucket, c.bucket) in (${BUDGET_BUCKETS_SQL}))
      group by coalesce(p.id, c.id), coalesce(p.name, c.name), coalesce(p.bucket, c.bucket)
      order by spend desc`,
    [from, to],
  );
  return rows.map((r) => ({
    categoryId: r.top_id, name: r.name ?? 'Uncategorised', bucket: r.bucket, spendPence: Number(r.top_id === null ? r.outflow : r.spend), ids: r.ids,
  }));
}

const budgetForCycleTool = define({
  name: 'budget_for_cycle',
  description: 'Budget versus actual spend per category and bucket for one cycle. budgetPence is null where no budget is set (unknown, not zero).',
  schema: z.object({ cycleId: cycleIdSchema }).strict(),
  props: { cycleId: { type: 'string', description: 'Cycle id YYYY-MM' } },
  async run(db, i, ctx) {
    parseCycleId(i.cycleId);
    const view = await getCycleView(db, i.cycleId, ctx.today);
    const rows = await spendRows(db, view.cycle.start, view.cycle.end);
    const idsByCat = new Map(rows.filter((r) => r.categoryId).map((r) => [r.categoryId as string, r.ids]));
    const tables = view.tables.map((t) => ({
      bucket: t.bucket, totalBudgetPence: t.totalBudgetPence, totalActualPence: t.totalActualPence,
      categories: t.lines.map((l) => {
        const ids = idsByCat.get(l.categoryId) ?? [];
        ctx.book.add({
          label: `${l.name} spent, ${view.cycle.name}`, pence: l.actualPence, transactionIds: ids,
          href: queryHref({ category: l.categoryId, from: view.cycle.start, to: view.cycle.end }),
        });
        if (l.budgetPence !== null) ctx.book.add({ label: `${l.name} budget, ${view.cycle.name}`, pence: l.budgetPence, transactionIds: [] });
        return {
          categoryId: l.categoryId, name: l.name, budgetPence: l.budgetPence, actualPence: l.actualPence, leftPence: l.leftPence,
          transactionIds: ids.slice(0, MAX_IDS_SHOWN), moreIdsNotShown: Math.max(0, ids.length - MAX_IDS_SHOWN),
        };
      }),
    }));
    for (const t of tables) {
      ctx.book.add({ label: `${t.bucket} budget total, ${view.cycle.name}`, pence: t.totalBudgetPence, transactionIds: [] });
    }
    return { cycle: view.cycle, hasAnyBudget: view.hasAnyBudget, isOpen: view.isOpen, tables, uncategorised: view.uncategorised };
  },
});

const listPotsTool = define({
  name: 'list_pots',
  description: 'Savings pots for one-off costs: target, saved so far, due date and whether it is on track.',
  schema: z.object({}).strict(),
  props: {},
  async run(db, _in, ctx) {
    const s = await getPotsSummary(db, ctx.today);
    for (const p of s.pots) {
      ctx.book.add({ label: `${p.name} target`, pence: p.targetPence, transactionIds: [] });
      ctx.book.add({ label: `${p.name} saved`, pence: p.savedPence, transactionIds: [] });
      ctx.book.add({ label: `${p.name} remaining`, pence: p.remainingPence, transactionIds: [] });
    }
    return {
      pots: s.pots.map((p) => ({
        id: p.id, name: p.name, targetPence: p.targetPence, savedPence: p.savedPence, remainingPence: p.remainingPence,
        dueOn: p.dueOn, covered: p.covered, note: p.coveredNote,
      })),
    };
  },
});

const listLoansTool = define({
  name: 'list_loans',
  description: 'Loans: balance, payment, rate and payoff. Unknown values are null with a note.',
  schema: z.object({}).strict(),
  props: {},
  async run(db, _in, ctx) {
    const s = await getLoansSummary(db, ctx.today);
    for (const l of s.loans) {
      ctx.book.add({ label: `${l.name} balance`, pence: l.balancePence, transactionIds: [] });
      ctx.book.add({ label: `${l.name} payment`, pence: l.paymentPence, transactionIds: [] });
    }
    return {
      totalBalancePence: s.totalBalancePence,
      loans: s.loans.map((l) => ({
        name: l.name, balancePence: l.balancePence, paymentPence: l.paymentPence, paymentsLeft: l.paymentsLeft,
        payoffDate: l.payoffDate, payoffNote: l.payoffNote,
      })),
    };
  },
});

const listSubscriptionsTool = define({
  name: 'list_subscriptions',
  description: 'Detected subscriptions with last amount, cadence, annual cost and flags (new, price rise, duplicate, charged after cancel).',
  schema: z.object({}).strict(),
  props: {},
  async run(db, _in, ctx) {
    const subs = await listSubscriptions(db);
    for (const s of subs) {
      const ids = s.flags.flatMap((f) => ('txIds' in f ? f.txIds : []));
      if (s.lastAmountPence !== null) ctx.book.add({ label: `${s.merchant} last charge`, pence: s.lastAmountPence, transactionIds: ids });
      if (s.annualPence !== null) ctx.book.add({ label: `${s.merchant} per year`, pence: s.annualPence, transactionIds: ids });
    }
    return {
      subscriptions: subs.map((s) => ({
        merchant: s.merchant, status: s.status, cadence: s.cadence, lastAmountPence: s.lastAmountPence, annualPence: s.annualPence,
        flags: s.flags.map((f) => f.kind),
        transactionIds: s.flags.flatMap((f) => ('txIds' in f ? f.txIds : [])).slice(0, MAX_IDS_SHOWN),
      })),
    };
  },
});

const listInsightsTool = define({
  name: 'list_insights',
  description: 'Saving pointers already computed from the ledger, each with a per-year saving and the evidence row ids.',
  schema: z.object({}).strict(),
  props: {},
  async run(db, _in, ctx) {
    const pointers = await listStoredPointers(db);
    for (const p of pointers) ctx.book.add({ label: p.title, pence: p.annualSavingPence, transactionIds: p.evidence.txIds ?? [], href: p.href });
    return {
      pointers: pointers.map((p) => ({ title: p.title, annualSavingPence: p.annualSavingPence, transactionIds: (p.evidence.txIds ?? []).slice(0, MAX_IDS_SHOWN) })),
    };
  },
});

export const AGENT_TOOLS: AgentTool[] = [
  currentCycleTool, listCategoriesTool, queryTransactionsTool, spendByCategoryTool, budgetForCycleTool,
  listPotsTool, listLoansTool, listSubscriptionsTool, listInsightsTool,
];

export const TOOL_BY_NAME = new Map(AGENT_TOOLS.map((t) => [t.name, t]));
