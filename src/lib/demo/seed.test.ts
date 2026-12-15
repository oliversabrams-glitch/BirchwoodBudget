import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_TODAY, cycleById, lastNCycles } from '@/lib/cycles';
import { currentCycle, lastClosedCycle } from '@/lib/data/cycle';
import { listTransactions } from '@/lib/data/transactions';
import { listCategoryTree } from '@/lib/data/categories';
import { listAccounts } from '@/lib/data/accounts';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, type TestDb } from '@/test/db';
import { DEMO_PARSER_VERSION, DEMO_USER_ID } from './constants';
import { SAMPLE_CATEGORIES } from './sample';
import { buildDemoPlan, ensureDemoUser, seedDemo, splitInt } from './seed';

let root: TestDb;
let db: Db;

beforeAll(async () => {
  root = await createTestDb();
  await ensureDemoUser(root, DEMO_USER_ID);
  db = asUser(root, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => { await root.pg.close(); });

describe('splitInt', () => {
  it('always sums exactly to the total', () => {
    for (const total of [1, 7, 100, 12345, 99999]) {
      for (const w of [[1], [1, 1], [62, 26, 12], [20, 99, 3, 41]]) {
        expect(splitInt(total, w).reduce((a, b) => a + b, 0)).toBe(total);
      }
    }
  });
});

describe('demo plan (pure)', () => {
  it('covers 14 cycles ending with the last closed cycle relative to the fixed demo today', () => {
    const plan = buildDemoPlan();
    expect(DEMO_TODAY).toBe('2026-12-10');
    expect(plan.cycles).toEqual(lastNCycles('2026-11', 14));
    expect(plan.cycles[0]).toBe('2025-10');
  });
  it('is deterministic', () => {
    expect(buildDemoPlan()).toEqual(buildDemoPlan());
  });
  it('every amount is a non-zero safe integer and every date lies in its statement period', () => {
    const plan = buildDemoPlan();
    const byKey = new Map(plan.statements.map((s) => [s.key, s]));
    for (const t of plan.txns) {
      expect(Number.isSafeInteger(t.amountPence) && t.amountPence !== 0).toBe(true);
      const s = byKey.get(t.stmtKey)!;
      expect(t.postedOn >= s.periodStart && t.postedOn <= s.periodEnd, `${t.key} ${t.postedOn}`).toBe(true);
    }
  });
});

describe('seeded database', () => {
  it('seeding creates both synthetic accounts, masked to last 4', async () => {
    const accounts = await listAccounts(db);
    expect(accounts.map((a) => [a.name, a.maskLast4]).sort()).toEqual([['Amex', '5678'], ['Investec current', '1234']]);
  });

  it('every statement reconciles: opening + sum(amounts) = printed closing = computed closing', async () => {
    const rows = await db.query<{ id: string; opening: number; closing: number; computed: number; sum: number; status: string; parser_version: string }>(
      `select s.id, s.opening_balance_pence as opening, s.closing_balance_pence as closing, s.computed_closing_pence as computed,
              coalesce(sum(t.amount_pence), 0)::bigint as sum, s.status, s.parser_version
         from statements s left join transactions t on t.statement_id = s.id group by s.id`,
    );
    expect(rows.length).toBe(14 * 2 + 2);
    for (const r of rows) {
      expect(r.opening + r.sum, r.id).toBe(r.closing);
      expect(r.computed).toBe(r.closing);
      expect(r.parser_version).toBe(DEMO_PARSER_VERSION);
    }
    expect(rows.filter((r) => r.status === 'posted')).toHaveLength(28);
    expect(rows.filter((r) => r.status === 'reconciled')).toHaveLength(2);
  });

  it('statements chain: each opening equals the previous closing for the same account', async () => {
    const rows = await db.query<{ account_id: string; opening: number; closing: number }>(
      'select account_id, opening_balance_pence as opening, closing_balance_pence as closing from statements order by account_id, period_start',
    );
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].account_id === rows[i - 1].account_id) expect(rows[i].opening).toBe(rows[i - 1].closing);
    }
  });

  it('running balance on the last line of each statement equals the closing balance', async () => {
    const rows = await db.query<{ closing: number; last: number }>(
      `select s.closing_balance_pence as closing,
              (select running_balance_pence from transactions t where t.statement_id = s.id order by source_line_no desc limit 1) as last
         from statements s`,
    );
    for (const r of rows) expect(r.last).toBe(r.closing);
  });

  it('category totals for the last closed cycle equal the mock-up figures exactly', async () => {
    const closed = await lastClosedCycle(db, DEMO_TODAY);
    expect(closed.id).toBe('2026-11');
    const { rows } = await listTransactions(db, { from: closed.start, to: closed.end, limit: 10000 });
    const byCat = new Map<string, number>();
    for (const r of rows) byCat.set(r.categoryName!, (byCat.get(r.categoryName!) ?? 0) + r.amountPence);
    const expected: Record<string, number> = {
      Mortgage: 240000, 'Council tax': 24000, 'Energy and water': 29600, Insurance: 12000, 'Loan repayments': 48000,
      'One-off pots': 55000, Groceries: 74200, 'Eating out': 26800, 'Transport and fuel': 19100, Kids: 31000, Shopping: 34900,
    };
    for (const [name, pence] of Object.entries(expected)) expect(-byCat.get(name)!, name).toBe(pence);
    // Bucket totals shown on Home: fixed 3,536, pots 550, flexible 1,860.
    const spend = (names: string[]) => names.reduce((a, n) => a - byCat.get(n)!, 0);
    expect(spend(['Mortgage', 'Council tax', 'Energy and water', 'Insurance', 'Loan repayments'])).toBe(353600);
    expect(spend(['Groceries', 'Eating out', 'Transport and fuel', 'Kids', 'Shopping'])).toBe(186000);
  });

  it('every category matches the mock-up in every cycle of the mock-up window', async () => {
    const rows = await db.query<{ cat: string; cyc: string; spent: number }>(
      `select c.name as cat, to_char(t.posted_on + (case when extract(day from t.posted_on) >= 24 then interval '1 month' else interval '0' end), 'YYYY-MM') as cyc,
              (-sum(t.amount_pence))::bigint as spent
         from transactions t join categories c on c.id = t.category_id
        where t.status = 'posted' and c.bucket in ('fixed','non_monthly','flexible') group by 1, 2`,
    );
    const got = new Map(rows.map((r) => [`${r.cat}|${r.cyc}`, r.spent]));
    const window = lastNCycles('2026-11', 12);
    for (const cat of SAMPLE_CATEGORIES) {
      window.forEach((cyc, i) => expect(got.get(`${cat.name}|${cyc}`), `${cat.name} ${cyc}`).toBe(cat.poundsByCycle[i] * 100));
    }
  });

  it('the Amex payment is a matched transfer pair that nets to zero, so card spend is counted once', async () => {
    const pairs = await db.query<{ transfer_pair_id: string; n: number; net: number }>(
      `select transfer_pair_id, count(*)::bigint as n, sum(amount_pence)::bigint as net from transactions
        where transfer_pair_id is not null group by 1`,
    );
    expect(pairs).toHaveLength(15); // 14 posted cycles + the open (staged) one
    for (const p of pairs) {
      expect(p.n).toBe(2);
      expect(p.net).toBe(0);
    }
    const flagged = await db.query<{ is_transfer: boolean; bucket: string }>(
      'select t.is_transfer, c.bucket from transactions t join categories c on c.id = t.category_id where t.transfer_pair_id is not null',
    );
    expect(flagged.every((f) => f.is_transfer && f.bucket === 'transfer')).toBe(true);
  });

  it('staged lines are excluded from the ledger and feed the review queue', async () => {
    const q = await db.query<{ merchant: string; suggested: string }>(
      `select t.merchant, c.name as suggested from review_queue r join transactions t on t.id = r.transaction_id
         join categories c on c.id = r.suggested_category_id where r.resolved_at is null order by t.merchant`,
    );
    expect(q.map((x) => [x.merchant, x.suggested])).toEqual([
      ['Bazaar Online Marketplace', 'Shopping'], ['Metro Travel', 'Transport and fuel'], ['The Coffee Hatch', 'Eating out'],
    ]);
    const staged = await listTransactions(db, { status: 'staged' });
    expect(staged.count).toBe(5);
    expect((await listTransactions(db, { from: '2026-11-24' })).count).toBe(0);
  });

  it('budgets are year_plan rows matching the mock-up and total 6,200 a cycle', async () => {
    const rows = await db.query<{ amount_pence: number; kind: string; cycle_id: string | null }>('select amount_pence, kind, cycle_id from budgets');
    expect(rows).toHaveLength(11);
    expect(rows.every((r) => r.kind === 'year_plan' && r.cycle_id === null)).toBe(true);
    expect(rows.reduce((a, r) => a + r.amount_pence, 0)).toBe(620000);
  });

  it('pots, loans, subscriptions and tags match the mock-up', async () => {
    const pots = await db.query<{ name: string; per: number; saved: number }>(
      `select p.name, 0 as per, (p.saved_pence_opening + coalesce(sum(pc.amount_pence), 0))::bigint as saved
         from pots p left join pot_contributions pc on pc.pot_id = p.id group by p.id order by p.due_on`,
    );
    expect(Object.fromEntries(pots.map((p) => [p.name, p.saved]))).toEqual({
      'Boiler service': 8000, 'Summer holiday': 90000, 'Car insurance renewal': 24000, 'Christmas 2027': 0,
    });
    const loans = await db.query<{ name: string; balance_pence: number; payment_pence: number; annual_rate_bp: number | null; paid: number }>(
      `select l.name, l.balance_pence, l.payment_pence, l.annual_rate_bp, (select count(*) from loan_payments p where p.loan_id = l.id)::bigint as paid from loans l`,
    );
    expect(loans.reduce((a, l) => a + l.balance_pence, 0)).toBe(735000);
    expect(loans.reduce((a, l) => a + l.payment_pence, 0)).toBe(48000);
    expect(loans.find((l) => l.name === 'Car repair loan')!.annual_rate_bp).toBeNull(); // unknown stays unknown
    expect(loans.every((l) => l.paid === 14)).toBe(true);
    const subs = await db.query<{ merchant: string; last_amount_pence: number }>("select merchant, last_amount_pence from subscriptions where status <> 'ignored'");
    expect(subs).toHaveLength(7);
    expect(subs.reduce((a, s) => a + s.last_amount_pence, 0)).toBe(10993); // 109.93 a month
    const kinds = await db.query<{ kind: string }>('select kind from subscription_events');
    expect(kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(['price_rise', 'duplicate', 'new', 'detected']));
    expect((await db.query('select 1 from tags')).length).toBe(3);
  });

  it('subscription charges are actual ledger rows (last cycle has the duplicate AudioBooks Plus charge)', async () => {
    const r = await listTransactions(db, { merchantContains: 'AudioBooks Plus', from: '2026-10-24', to: '2026-11-23' });
    expect(r.count).toBe(2);
    expect(r.totalPence).toBe(-1798);
  });

  it('category tree is two levels with the mock-up sub-categories', async () => {
    const tree = await listCategoryTree(db);
    const g = tree.find((t) => t.name === 'Groceries')!;
    expect(g.bucket).toBe('flexible');
    expect(g.children.map((c) => c.name)).toEqual(['Supermarkets', 'Online delivery', 'Top-up shops']);
    expect(tree.find((t) => t.name === 'Mortgage')!.bucket).toBe('fixed');
    expect(tree.find((t) => t.name === 'One-off pots')!.bucket).toBe('non_monthly');
  });

  it('everything is labelled sample and carries only masked account numbers; no real-looking data', async () => {
    const notes = await db.query<{ note: string }>('select distinct note from transactions');
    expect(notes).toEqual([{ note: 'Sample data (demo seed)' }]);
    const cur = await currentCycle(db, DEMO_TODAY);
    expect(cur).toEqual(cycleById('2026-12', 24));
  });
});
