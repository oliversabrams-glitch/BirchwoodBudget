/**
 * Demo seed. SAMPLE DATA ONLY: synthetic, deterministic, labelled (binding rules 5 and 10).
 *
 * Builds ~14 cycles ending with the last closed cycle relative to the fixed demo "today" (2026-12-10),
 * driven by the mock-up's sample figures. Individual transactions are generated per cycle so that each
 * category's total equals the mock-up figure exactly, in integer pence. Every statement reconciles.
 *
 * `buildDemoPlan()` is pure (no database) so tests can check the numbers; `seedDemo()` writes it.
 */
import { createHash } from 'node:crypto';
import { addCycles, addDays, cycleById, DEMO_TODAY, lastNCycles, cycleOf } from '@/lib/cycles';
import type { Db } from '@/lib/db/types';
import type { CycleId, IsoDate } from '@/lib/types';
import { DEMO_EMAIL, DEMO_NOTE, DEMO_PARSER_VERSION } from './constants';
import {
  DUPLICATE_CYCLE, SAMPLE_AMEX_OPENING_PENCE, SAMPLE_CATEGORIES, SAMPLE_INCOME_PENCE, SAMPLE_INVESTEC_OPENING_PENCE,
  SAMPLE_LOANS, SAMPLE_POTS, SAMPLE_SUBSCRIPTIONS, SAMPLE_TAGS, SUBSCRIPTIONS_SUB,
} from './sample';
import { seed as seedA } from './seeds/a';
import { seed as seedB } from './seeds/b';
import { seed as seedC } from './seeds/c';
import { seed as seedD } from './seeds/d';
import { seed as seedE } from './seeds/e';
import { seed as seedF } from './seeds/f';
import { seed as seedG } from './seeds/g';
import { seed as seedH } from './seeds/h';

export const DEMO_START_DAY = 24;
export const DEMO_CYCLE_COUNT = 14;
/** The mock-up's 12 cycles are 2025-12 .. 2026-11; the 2 cycles before that reuse the first two figures. */
const MOCK_FIRST_CYCLE: CycleId = '2025-12';

type AcctKey = 'inv' | 'amex';

export interface PlanTxn {
  key: string;
  stmtKey: string;
  acct: AcctKey;
  postedOn: IsoDate;
  merchant: string;
  description: string;
  amountPence: number;
  category: string | null;
  sub: string | null;
  status: 'posted' | 'staged';
  isTransfer?: boolean;
  pairKey?: string;
  tags?: string[];
  loan?: string;
  subscription?: string;
  line: number;
  runningBalancePence: number;
}

export interface PlanStatement {
  key: string;
  acct: AcctKey;
  cycleId: CycleId;
  periodStart: IsoDate;
  periodEnd: IsoDate;
  openingPence: number;
  closingPence: number;
  status: 'posted' | 'reconciled';
}

export interface DemoPlan {
  cycles: CycleId[];
  statements: PlanStatement[];
  txns: PlanTxn[];
}

// ---------- deterministic helpers ----------

export function demoUuid(label: string): string {
  const h = createHash('sha256').update(`birchwood-demo:${label}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Split `total` (integer pence) into parts proportional to integer `weights`; parts sum to total exactly. */
export function splitInt(total: number, weights: number[]): number[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let prevCum = 0;
  let w = 0;
  for (const wi of weights) {
    w += wi;
    const cum = Math.floor((total * w) / sumW);
    out.push(cum - prevCum);
    prevCum = cum;
  }
  return out;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** A date in the cycle that ends in `cycleId`, on `day` (1-23) of the END month. */
const endMonthDay = (cycleId: CycleId, day: number): IsoDate => `${cycleId}-${pad2(day)}`;
/** Day 24-28 of the START month. */
const startMonthDay = (cycleId: CycleId, day: number): IsoDate => `${addCycles(cycleId, -1)}-${pad2(day)}`;

function subscriptionPrice(prices: [string, number][], cycleId: CycleId): number {
  let p = prices[0][1];
  for (const [from, pence] of prices) if (from <= cycleId) p = pence;
  return p;
}

// ---------- plan ----------

type RawTxn = Omit<PlanTxn, 'line' | 'runningBalancePence' | 'stmtKey'> & { stmtKey?: string };

export function buildDemoPlan(): DemoPlan {
  const lastClosed = addCycles(cycleOf(DEMO_TODAY, DEMO_START_DAY).id, -1); // 2026-11
  const cycles = lastNCycles(lastClosed, DEMO_CYCLE_COUNT);
  const raw: RawTxn[] = [];
  const stmtKey = (acct: AcctKey, c: CycleId) => `${acct}:${c}`;

  cycles.forEach((cycleId, ci) => {
    const r = rng(1000 + ci);
    const mockIdx = Math.max(0, cycles.indexOf(cycleId) - cycles.indexOf(MOCK_FIRST_CYCLE));
    const cyc = cycleById(cycleId, DEMO_START_DAY);
    const add = (t: Omit<RawTxn, 'key' | 'status' | 'stmtKey'>) =>
      raw.push({ ...t, key: `${cycleId}:${raw.length}`, status: 'posted', stmtKey: stmtKey(t.acct, cycleId) });
    const anyDay = () => addDays(cyc.start, Math.floor(r() * 28));

    // Income (Investec).
    add({ acct: 'inv', postedOn: startMonthDay(cycleId, 28), merchant: 'Sample Employer Payroll', description: 'SAMPLE EMPLOYER PAYROLL', amountPence: SAMPLE_INCOME_PENCE, category: 'Income', sub: null });

    for (const cat of SAMPLE_CATEGORIES) {
      const total = cat.poundsByCycle[mockIdx] * 100;
      const spend = (t: { acct: AcctKey; postedOn: IsoDate; merchant: string; amountPence: number; sub?: string | null; tags?: string[]; loan?: string; subscription?: string; descPrefix?: string }) =>
        add({
          acct: t.acct, postedOn: t.postedOn, merchant: t.merchant,
          description: `${t.descPrefix ?? (t.acct === 'inv' ? 'CARD PAYMENT TO ' : '')}${t.merchant.toUpperCase()}`,
          amountPence: -t.amountPence, category: cat.name, sub: t.sub ?? null, tags: t.tags, loan: t.loan, subscription: t.subscription,
        });

      if (cat.name === 'Mortgage') spend({ acct: 'inv', postedOn: endMonthDay(cycleId, 1), merchant: 'Oakfield Mortgage', amountPence: total, descPrefix: 'DIRECT DEBIT ' });
      else if (cat.name === 'Council tax') spend({ acct: 'inv', postedOn: endMonthDay(cycleId, 5), merchant: 'Sample Borough Council', amountPence: total, descPrefix: 'DIRECT DEBIT ' });
      else if (cat.name === 'Insurance') spend({ acct: 'inv', postedOn: endMonthDay(cycleId, 20), merchant: 'Hearthguard Insurance', amountPence: total, descPrefix: 'DIRECT DEBIT ' });
      else if (cat.name === 'One-off pots') spend({ acct: 'inv', postedOn: startMonthDay(cycleId, 25), merchant: 'Savings Pots Standing Order', amountPence: total, descPrefix: 'STANDING ORDER ' });
      else if (cat.name === 'Loan repayments') {
        SAMPLE_LOANS.forEach((l) =>
          spend({ acct: 'inv', postedOn: endMonthDay(cycleId, 15), merchant: l.name.replace(' (0%)', ''), amountPence: l.paymentPence, loan: l.name, descPrefix: 'STANDING ORDER ' }),
        );
        if (SAMPLE_LOANS.reduce((a, l) => a + l.paymentPence, 0) !== total) throw new Error('loan payments must equal the Loan repayments figure');
      } else if (cat.subs) {
        // Subscriptions are carved out of Shopping (the mock-up has no Subscriptions category).
        let remaining = total;
        if (cat.name === 'Shopping') {
          for (const s of SAMPLE_SUBSCRIPTIONS) {
            if (s.firstCycle > cycleId) continue;
            const price = subscriptionPrice(s.prices, cycleId);
            const times = s.merchant === 'AudioBooks Plus' && cycleId === DUPLICATE_CYCLE ? 2 : 1;
            for (let n = 0; n < times; n++) {
              spend({ acct: s.account, postedOn: endMonthDay(cycleId, s.day + n * 3), merchant: s.merchant, amountPence: price, sub: SUBSCRIPTIONS_SUB, subscription: s.merchant });
              remaining -= price;
            }
          }
          if (remaining < 5000) throw new Error('Shopping remainder too small after subscriptions');
        }
        const shares = cat.subs.map((s, k) =>
          k < cat.subs!.length - 1 ? Math.max(1, s.sharePct + (((ci * 7 + k * 3) % 5) - 2)) : 0,
        );
        shares[shares.length - 1] = Math.max(1, 100 - shares.slice(0, -1).reduce((a, b) => a + b, 0));
        const subTotals = splitInt(remaining, shares);
        cat.subs.forEach((s, k) => {
          const pieces = cat.name === 'Energy and water' ? 1 : Math.max(1, Math.min(2 + Math.floor(r() * 3), Math.floor(subTotals[k] / 1500)));
          const parts = splitInt(subTotals[k], Array.from({ length: pieces }, () => 20 + Math.floor(r() * 80)));
          parts.forEach((amt, pi) => {
            if (amt <= 0) throw new Error('demo seed produced a non-positive amount');
            const merchant = s.merchants[pi % s.merchants.length];
            const acct: AcctKey =
              cat.name === 'Energy and water' ? 'inv' : cat.name === 'Transport and fuel' && s.name === 'Fuel' ? 'inv' : r() < 0.3 ? 'inv' : 'amex';
            const tags = s.name === 'Gifts' ? ['gift'] : s.name === 'Clubs and activities' ? ['family'] : s.name === 'Takeaway' && pi === 0 ? ['treat'] : undefined;
            const date = cat.name === 'Energy and water' ? endMonthDay(cycleId, s.name === 'Water' ? 12 : 10) : anyDay();
            spend({ acct, postedOn: date, merchant, amountPence: amt, sub: s.name, tags, descPrefix: cat.name === 'Energy and water' ? 'DIRECT DEBIT ' : undefined });
          });
        });
      }
    }
  });

  // Amex payments (transfer pairs): each cycle pays the previous cycle's closing balance.
  const amexCharges = (c: CycleId) => -raw.filter((t) => t.acct === 'amex' && t.stmtKey === stmtKey('amex', c) && !t.isTransfer).reduce((a, t) => a + t.amountPence, 0);
  cycles.forEach((cycleId, ci) => {
    const paid = ci === 0 ? -SAMPLE_AMEX_OPENING_PENCE : amexCharges(cycles[ci - 1]);
    const pairKey = `pair:${cycleId}`;
    const date = endMonthDay(cycleId, 8);
    for (const acct of ['inv', 'amex'] as const) {
      raw.push({
        key: `${cycleId}:pay:${acct}`, stmtKey: stmtKey(acct, cycleId), acct, postedOn: date,
        merchant: acct === 'inv' ? 'Amex payment' : 'Payment received',
        description: acct === 'inv' ? 'AMEX CARD PAYMENT' : 'PAYMENT RECEIVED THANK YOU',
        amountPence: acct === 'inv' ? -paid : paid, category: 'Transfers', sub: null, status: 'posted', isTransfer: true, pairKey,
      });
    }
  });

  // Staged (not yet posted) lines for the open Dec 2026 cycle: they feed the review queue.
  const openId = cycleOf(DEMO_TODAY, DEMO_START_DAY).id;
  const payDec = amexCharges(lastClosed);
  const staged: Omit<RawTxn, 'key' | 'status'>[] = [
    { stmtKey: stmtKey('inv', openId), acct: 'inv', postedOn: '2026-12-02', merchant: 'The Coffee Hatch', description: 'CARD PAYMENT TO THE COFFEE HATCH', amountPence: -740, category: null, sub: null },
    { stmtKey: stmtKey('inv', openId), acct: 'inv', postedOn: '2026-12-05', merchant: 'Metro Travel', description: 'CARD PAYMENT TO METRO TRAVEL', amountPence: -1860, category: null, sub: null },
    { stmtKey: stmtKey('inv', openId), acct: 'inv', postedOn: '2026-12-08', merchant: 'Amex payment', description: 'AMEX CARD PAYMENT', amountPence: -payDec, category: 'Transfers', sub: null, isTransfer: true, pairKey: `pair:${openId}` },
    { stmtKey: stmtKey('amex', openId), acct: 'amex', postedOn: '2026-12-08', merchant: 'Payment received', description: 'PAYMENT RECEIVED THANK YOU', amountPence: payDec, category: 'Transfers', sub: null, isTransfer: true, pairKey: `pair:${openId}` },
    { stmtKey: stmtKey('amex', openId), acct: 'amex', postedOn: '2026-12-09', merchant: 'Bazaar Online Marketplace', description: 'BAZAAR ONLINE MARKETPLACE', amountPence: -4299, category: null, sub: null },
  ];
  staged.forEach((t, i) => raw.push({ ...t, key: `${openId}:staged:${i}`, status: 'staged' }));

  // Statements, running balances and line numbers.
  const statements: PlanStatement[] = [];
  const txns: PlanTxn[] = [];
  for (const acct of ['inv', 'amex'] as const) {
    let opening = acct === 'inv' ? SAMPLE_INVESTEC_OPENING_PENCE : SAMPLE_AMEX_OPENING_PENCE;
    for (const cycleId of [...cycles, openId]) {
      const key = stmtKey(acct, cycleId);
      const rows = raw.filter((t) => t.stmtKey === key);
      if (!rows.length) continue;
      const isOpen = cycleId === openId;
      // Stable order: date, then payments/income before spend, then generation order.
      const ordered = rows.map((t, i) => ({ t, i })).sort((a, b) => a.t.postedOn.localeCompare(b.t.postedOn) || a.i - b.i);
      let bal = opening;
      ordered.forEach(({ t }, n) => {
        bal += t.amountPence;
        txns.push({ ...t, stmtKey: key, line: n + 1, runningBalancePence: bal });
      });
      const cyc = cycleById(cycleId, DEMO_START_DAY);
      statements.push({
        key, acct, cycleId, periodStart: cyc.start, periodEnd: isOpen ? '2026-12-09' : cyc.end,
        openingPence: opening, closingPence: bal, status: isOpen ? 'reconciled' : 'posted',
      });
      opening = bal;
    }
  }
  return { cycles, statements, txns };
}

// ---------- database writes ----------

async function insertMany(db: Db, table: string, cols: string[], rows: unknown[][], chunk = 150): Promise<void> {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part.map((row) => `(${row.map((v) => { params.push(v); return `$${params.length}`; }).join(', ')})`);
    await db.query(`insert into ${table} (${cols.join(', ')}) values ${values.join(', ')}`, params);
  }
}

/**
 * Seeds the core demo data for `userId`. `db` should be bound to that user (or be an admin Db).
 * Lane seed extensions run afterwards, in order.
 */
export async function seedDemo(db: Db, userId: string): Promise<void> {
  const plan = buildDemoPlan();
  const id = demoUuid;
  const o = userId;
  await db.tx(async (tx) => {
    await tx.query('insert into cycle_settings (owner_id, start_day, effective_from) values ($1, $2, $3::date)', [o, DEMO_START_DAY, '2025-01-01']);

    // Accounts
    const acctId: Record<AcctKey, string> = { inv: id('acct:inv'), amex: id('acct:amex') };
    await insertMany(tx, 'accounts', ['id', 'owner_id', 'name', 'institution', 'kind', 'mask_last4'], [
      [acctId.inv, o, 'Investec current', 'investec', 'current', '1234'],
      [acctId.amex, o, 'Amex', 'amex', 'credit_card', '5678'],
    ]);

    // Categories (top level first, then sub-categories)
    const catId = (name: string) => id(`cat:${name}`);
    const subId = (cat: string, sub: string) => id(`sub:${cat}:${sub}`);
    const tops: unknown[][] = [];
    let sort = 0;
    for (const c of SAMPLE_CATEGORIES) tops.push([catId(c.name), o, c.name, null, c.bucket, (sort += 10)]);
    tops.push([catId('Income'), o, 'Income', null, 'income', (sort += 10)]);
    tops.push([catId('Transfers'), o, 'Transfers', null, 'transfer', (sort += 10)]);
    await insertMany(tx, 'categories', ['id', 'owner_id', 'name', 'parent_id', 'bucket', 'sort_order'], tops);
    const subs: unknown[][] = [];
    for (const c of SAMPLE_CATEGORIES) {
      (c.subs ?? []).forEach((s, k) => subs.push([subId(c.name, s.name), o, s.name, catId(c.name), c.bucket, (k + 1) * 10]));
      if (c.name === 'Shopping') subs.push([subId(c.name, SUBSCRIPTIONS_SUB), o, SUBSCRIPTIONS_SUB, catId(c.name), c.bucket, 90]);
    }
    await insertMany(tx, 'categories', ['id', 'owner_id', 'name', 'parent_id', 'bucket', 'sort_order'], subs);

    // Budgets: the year plan (default per-cycle amount per category)
    await insertMany(tx, 'budgets', ['id', 'owner_id', 'category_id', 'amount_pence', 'kind'],
      SAMPLE_CATEGORIES.map((c) => [id(`budget:${c.name}`), o, catId(c.name), c.budgetPence, 'year_plan']));

    // Statements
    const stmtId = (k: string) => id(`stmt:${k}`);
    await insertMany(tx, 'statements',
      ['id', 'owner_id', 'account_id', 'period_start', 'period_end', 'opening_balance_pence', 'closing_balance_pence', 'computed_closing_pence',
        'status', 'file_sha256', 'source_format', 'parser_version', 'approved_at', 'posted_at'],
      plan.statements.map((s) => {
        const at = s.status === 'posted' ? `${addDays(s.periodEnd, 1)}T09:00:00Z` : null;
        return [stmtId(s.key), o, acctId[s.acct], s.periodStart, s.periodEnd, s.openingPence, s.closingPence, s.closingPence, s.status,
          createHash('sha256').update(`demo-seed:${s.key}`).digest('hex'), s.acct === 'inv' ? 'investec_pdf' : 'amex_csv', DEMO_PARSER_VERSION, at, at];
      }));

    // Transactions
    const txId = (k: string) => id(`tx:${k}`);
    await insertMany(tx, 'transactions',
      ['id', 'owner_id', 'statement_id', 'account_id', 'posted_on', 'raw_description', 'merchant', 'amount_pence', 'running_balance_pence',
        'category_id', 'subcategory_id', 'is_transfer', 'transfer_pair_id', 'source_line_no', 'status', 'note'],
      plan.txns.map((t) => [
        txId(t.key), o, stmtId(t.stmtKey), acctId[t.acct], t.postedOn, t.description, t.merchant, t.amountPence, t.runningBalancePence,
        t.category ? catId(t.category) : null, t.category && t.sub ? subId(t.category, t.sub) : null,
        t.isTransfer ?? false, t.pairKey ? id(t.pairKey) : null, t.line, t.status, DEMO_NOTE,
      ]));

    // Tags
    await insertMany(tx, 'tags', ['id', 'owner_id', 'name', 'colour'], SAMPLE_TAGS.map((t) => [id(`tag:${t.name}`), o, t.name, t.colour]));
    const tagRows: unknown[][] = [];
    plan.txns.forEach((t) => (t.tags ?? []).forEach((name) => tagRows.push([id(`tt:${t.key}:${name}`), o, txId(t.key), id(`tag:${name}`)])));
    await insertMany(tx, 'transaction_tags', ['id', 'owner_id', 'transaction_id', 'tag_id'], tagRows);

    // Review queue (the three staged, unmatched lines)
    const queue: [string, string, string][] = [
      ['The Coffee Hatch', 'Eating out', 'Coffee'], ['Metro Travel', 'Transport and fuel', 'Public transport'], ['Bazaar Online Marketplace', 'Shopping', 'Online marketplaces'],
    ];
    const queueRows = queue.map(([merchant, cat, sub]) => {
      const t = plan.txns.find((x) => x.status === 'staged' && x.merchant === merchant)!;
      return [id(`rq:${t.key}`), o, txId(t.key), 'No matching rule', catId(cat), subId(cat, sub)];
    });
    await insertMany(tx, 'review_queue', ['id', 'owner_id', 'transaction_id', 'reason', 'suggested_category_id', 'suggested_subcategory_id'], queueRows);

    // Pots: contributions only for the last few cycles; the rest is the opening balance (never a negative one).
    const lastClosed = plan.cycles[plan.cycles.length - 1];
    const potRows: unknown[][] = [];
    const contribRows: unknown[][] = [];
    for (const p of SAMPLE_POTS) {
      const n = Math.floor(p.savedPence / p.perCyclePence);
      potRows.push([id(`pot:${p.name}`), o, p.name, p.targetPence, p.dueOn, p.savedPence - n * p.perCyclePence, catId('One-off pots')]);
      for (let k = 0; k < n; k++) {
        const c = addCycles(lastClosed, -k);
        contribRows.push([id(`pc:${p.name}:${c}`), o, id(`pot:${p.name}`), c, p.perCyclePence]);
      }
    }
    await insertMany(tx, 'pots', ['id', 'owner_id', 'name', 'target_pence', 'due_on', 'saved_pence_opening', 'category_id'], potRows);
    await insertMany(tx, 'pot_contributions', ['id', 'owner_id', 'pot_id', 'cycle_id', 'amount_pence'], contribRows);

    // Loans and their payments (linked to the ledger rows). Balances are as at the end of the last closed cycle.
    const asOf = cycleById(lastClosed, DEMO_START_DAY).end;
    const payments = plan.txns.filter((t) => t.loan);
    await insertMany(tx, 'loans',
      ['id', 'owner_id', 'name', 'lender', 'opening_balance_pence', 'balance_pence', 'balance_as_of', 'payment_pence', 'payment_day', 'annual_rate_bp', 'category_id'],
      SAMPLE_LOANS.map((l) => {
        const n = payments.filter((p) => p.loan === l.name).length;
        return [id(`loan:${l.name}`), o, l.name, l.lender, l.balancePence + n * l.paymentPence, l.balancePence, asOf, l.paymentPence, 15, l.annualRateBp, catId('Loan repayments')];
      }));
    await insertMany(tx, 'loan_payments', ['id', 'owner_id', 'loan_id', 'paid_on', 'amount_pence', 'transaction_id'],
      payments.map((p) => [id(`lp:${p.key}`), o, id(`loan:${p.loan}`), p.postedOn, -p.amountPence, txId(p.key)]));

    // Subscriptions and their events
    const subTx = (m: string) => plan.txns.filter((t) => t.subscription === m);
    await insertMany(tx, 'subscriptions',
      ['id', 'owner_id', 'merchant', 'account_id', 'cadence', 'last_amount_pence', 'first_seen_on', 'last_seen_on', 'status'],
      SAMPLE_SUBSCRIPTIONS.map((s) => {
        const rows = subTx(s.merchant);
        const last = rows[rows.length - 1];
        return [id(`sub:${s.merchant}`), o, s.merchant, acctId[s.account], 'monthly', -last.amountPence, rows[0].postedOn, last.postedOn, 'active'];
      }));
    const events: unknown[][] = [];
    for (const s of SAMPLE_SUBSCRIPTIONS) {
      const rows = subTx(s.merchant);
      const sid = id(`sub:${s.merchant}`);
      events.push([id(`se:${s.merchant}:detected`), o, sid, s.firstCycle === plan.cycles[0] ? 'detected' : 'new', txId(rows[0].key), '{}']);
      const ri = rows.findIndex((t, i) => i > 0 && t.amountPence < rows[i - 1].amountPence);
      if (ri > 0) {
        events.push([id(`se:${s.merchant}:price_rise`), o, sid, 'price_rise', txId(rows[ri].key), JSON.stringify({ fromPence: -rows[ri - 1].amountPence, toPence: -rows[ri].amountPence })]);
      }
      const dup = rows.filter((t) => t.postedOn.slice(0, 7) === DUPLICATE_CYCLE);
      if (s.merchant === 'AudioBooks Plus' && dup.length === 2) {
        events.push([id(`se:${s.merchant}:duplicate`), o, sid, 'duplicate', txId(dup[1].key), JSON.stringify({ cycleId: DUPLICATE_CYCLE })]);
      }
    }
    await insertMany(tx, 'subscription_events', ['id', 'owner_id', 'subscription_id', 'kind', 'transaction_id', 'detail'], events);

    // Audit trail: one 'posted' event per posted statement.
    await insertMany(tx, 'import_audit', ['id', 'owner_id', 'statement_id', 'event', 'detail'],
      plan.statements.filter((s) => s.status === 'posted').map((s) => [id(`audit:${s.key}`), o, stmtId(s.key), 'posted', JSON.stringify({ sample: true })]));
  });

  // Lane extensions, in order. Each lane owns its own file in ./seeds.
  for (const seed of [seedA, seedB, seedC, seedD, seedE, seedF, seedG, seedH]) await seed(db, userId);
}

/** Ensure the demo user exists in auth.users (PGlite shim). Needs an admin Db. */
export async function ensureDemoUser(admin: Db, userId: string): Promise<void> {
  await admin.query('insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing', [userId, DEMO_EMAIL]);
}
