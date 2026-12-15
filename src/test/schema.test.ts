import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadMigrations } from '@/lib/db/migrations';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from './db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from './factories';

let db: TestDb;
let alice: string;
let bob: string;
let A: Db;
let B: Db;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
  bob = await createUser(db);
  A = asUser(db, alice);
  B = asUser(db, bob);
});
afterAll(async () => { await db.pg.close(); });

const TABLES = [
  'accounts', 'statements', 'categories', 'transactions', 'category_rules', 'category_history', 'review_queue',
  'cycle_settings', 'budgets', 'pots', 'pot_contributions', 'loans', 'loan_payments', 'subscriptions',
  'subscription_events', 'insights', 'tags', 'transaction_tags', 'agent_proposals', 'import_audit', 'app_settings',
];

/** Inserts one row (as `userDb`) into every table; returns ids by table. */
async function populate(u: Db): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  const one = async (table: string, sql: string, params: unknown[] = []) => {
    ids[table] = (await u.one<{ id: string }>(sql, params)).id;
  };
  ids.accounts = await makeAccount(u);
  ids.statements = await makeStatement(u, ids.accounts);
  ids.categories = await makeCategory(u);
  ids.transactions = await makeTransaction(u, { statementId: ids.statements, accountId: ids.accounts, amountPence: -500, categoryId: ids.categories });
  await one('category_rules', "insert into category_rules (pattern, match_type, category_id, source) values ('x','contains',$1,'seed') returning id", [ids.categories]);
  await one('category_history', "insert into category_history (transaction_id, to_category_id, changed_by) values ($1,$2,'user') returning id", [ids.transactions, ids.categories]);
  await one('review_queue', "insert into review_queue (transaction_id, reason) values ($1,'unmatched') returning id", [ids.transactions]);
  await one('cycle_settings', "insert into cycle_settings (start_day, effective_from) values (24, '2026-01-01') returning id");
  await one('budgets', "insert into budgets (category_id, amount_pence, kind) values ($1, 1000, 'year_plan') returning id", [ids.categories]);
  await one('pots', "insert into pots (name, target_pence, due_on) values ('p', 1000, '2027-01-01') returning id");
  await one('pot_contributions', "insert into pot_contributions (pot_id, cycle_id, amount_pence) values ($1,'2026-12',100) returning id", [ids.pots]);
  await one('loans', "insert into loans (name, opening_balance_pence, balance_pence, balance_as_of, payment_pence) values ('l', 1000, 900, '2026-11-23', 100) returning id");
  await one('loan_payments', "insert into loan_payments (loan_id, paid_on, amount_pence) values ($1,'2026-11-15',100) returning id", [ids.loans]);
  await one('subscriptions', "insert into subscriptions (merchant) values ('Sample Streaming') returning id");
  await one('subscription_events', "insert into subscription_events (subscription_id, kind) values ($1,'detected') returning id", [ids.subscriptions]);
  await one('insights', "insert into insights (kind, title) values ('k','t') returning id");
  await one('tags', "insert into tags (name) values ('holiday') returning id");
  await one('transaction_tags', 'insert into transaction_tags (transaction_id, tag_id) values ($1,$2) returning id', [ids.transactions, ids.tags]);
  await one('agent_proposals', "insert into agent_proposals (kind) values ('rule') returning id");
  await one('import_audit', "insert into import_audit (statement_id, event) values ($1,'uploaded') returning id", [ids.statements]);
  await one('app_settings', "insert into app_settings (key, value) values ('agent_name', '\"Birch\"') returning id");
  return ids;
}

describe('migrations', () => {
  it('apply cleanly in order and create every Wave 0 table with RLS enabled', async () => {
    expect(loadMigrations().length).toBeGreaterThanOrEqual(5);
    const rows = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r'",
    );
    const byName = new Map(rows.map((r) => [r.relname, r.relrowsecurity]));
    for (const t of TABLES) {
      expect(byName.has(t), `table ${t} exists`).toBe(true);
      expect(byName.get(t), `RLS enabled on ${t}`).toBe(true);
    }
  });

  it('every table has id, owner_id, created_at', async () => {
    for (const t of TABLES) {
      const cols = (await db.query<{ column_name: string }>(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [t],
      )).map((c) => c.column_name);
      expect(cols, t).toEqual(expect.arrayContaining(['id', 'owner_id', 'created_at']));
    }
  });

  it('money columns are bigint', async () => {
    const rows = await db.query<{ table_name: string; column_name: string; data_type: string }>(
      "select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' and column_name like '%pence'",
    );
    expect(rows.length).toBeGreaterThanOrEqual(14); // 14 pence columns at Wave 0; later lanes may add more
    for (const r of rows) expect(r.data_type, `${r.table_name}.${r.column_name}`).toBe('bigint');
  });

  it('the storage migration is skipped when the storage schema is absent', async () => {
    const buckets = await db.query("select 1 from pg_namespace where nspname = 'storage'");
    expect(buckets).toHaveLength(0);
  });
});

describe('row level security', () => {
  it('every Wave 0 table is present (lane tables are covered by rls-all-tables.test.ts)', async () => {
    const rows = await db.query<{ relname: string }>(
      "select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r'",
    );
    expect(rows.map((r) => r.relname)).toEqual(expect.arrayContaining(TABLES));
  });

  it('user A can write and read their own rows in every table', async () => {
    const ids = await populate(A);
    for (const t of TABLES) {
      const n = await A.query(`select id from ${t} where id = $1`, [ids[t]]);
      expect(n, t).toHaveLength(1);
    }
  });

  it('user B cannot read, update or delete user A rows in any table', async () => {
    const aRows = await db.query<{ id: string }>('select id from accounts where owner_id = $1', [alice]);
    expect(aRows.length).toBeGreaterThan(0);
    for (const t of TABLES) {
      expect(await B.query(`select id from ${t}`), `${t} read`).toHaveLength(0);
      if (t === 'import_audit') continue; // update/delete are not granted at all: see below
      const upd = await B.query(`update ${t} set owner_id = owner_id returning id`);
      expect(upd, `${t} update`).toHaveLength(0);
      const del = await B.query(`delete from ${t} returning id`);
      expect(del, `${t} delete`).toHaveLength(0);
    }
    // And A's data is intact.
    for (const t of TABLES) {
      const n = await db.one<{ n: number }>(`select count(*)::bigint as n from ${t} where owner_id = $1`, [alice]);
      expect(n.n, t).toBeGreaterThan(0);
    }
  });

  it('user B cannot insert a row owned by user A', async () => {
    await expect(
      B.query("insert into accounts (name, institution, kind, owner_id) values ('x','other','savings',$1)", [alice]),
    ).rejects.toThrow(/row-level security/);
  });

  it('an anonymous caller (no user) sees nothing and cannot insert', async () => {
    const anon = asUser(db, '00000000-0000-0000-0000-000000000000');
    expect(await anon.query('select id from accounts')).toHaveLength(0);
    await expect(anon.query("insert into accounts (name, institution, kind) values ('x','other','savings')")).rejects.toThrow();
  });

  it('import_audit is append-only: update and delete are rejected for the owner', async () => {
    const ok = await A.query("insert into import_audit (event) values ('approved') returning id");
    expect(ok).toHaveLength(1);
    await expect(A.query("update import_audit set event = 'tampered'")).rejects.toThrow(/permission denied/);
    await expect(A.query('delete from import_audit')).rejects.toThrow(/permission denied/);
    const events = await A.query<{ event: string }>('select event from import_audit order by created_at');
    expect(events.map((e) => e.event)).not.toContain('tampered');
  });
});

describe('constraints', () => {
  it('accounts only accept a 4-digit mask (never a full number)', async () => {
    await expect(makeAccount(A, { maskLast4: '12345678' })).rejects.toThrow(/check constraint/);
    await expect(makeAccount(A, { maskLast4: 'abcd' })).rejects.toThrow(/check constraint/);
    await expect(makeAccount(A, { maskLast4: '0042' })).resolves.toBeTruthy();
    await expect(makeAccount(A, { maskLast4: null })).resolves.toBeTruthy();
  });

  it('categories are limited to two levels', async () => {
    const top = await makeCategory(A, { name: 'Top', bucket: 'flexible' });
    const sub = await makeCategory(A, { name: 'Sub', parentId: top });
    await expect(makeCategory(A, { name: 'SubSub', parentId: sub })).rejects.toThrow(/two levels/);
    // a category that already has children cannot be moved under another one
    const other = await makeCategory(A, { name: 'Other' });
    await expect(A.query('update categories set parent_id = $1 where id = $2', [other, top])).rejects.toThrow(/two levels/);
    // a category cannot be its own parent
    await expect(A.query('update categories set parent_id = id where id = $1', [other])).rejects.toThrow(/own parent/);
  });

  it('category names are unique per parent, including top level', async () => {
    await makeCategory(A, { name: 'Unique top' });
    await expect(makeCategory(A, { name: 'Unique top' })).rejects.toThrow(/unique|duplicate/i);
    // same name under a different owner is fine
    await expect(makeCategory(B, { name: 'Unique top' })).resolves.toBeTruthy();
  });

  it('statement file hashes are unique per owner', async () => {
    const acct = await makeAccount(A);
    const sql = "insert into statements (account_id, file_sha256) values ($1, 'abc')";
    await A.query(sql, [acct]);
    await expect(A.query(sql, [acct])).rejects.toThrow(/unique|duplicate/i);
  });

  it('budgets: year_plan has no cycle, cycle rows need a valid id, no duplicates', async () => {
    const cat = await makeCategory(A);
    await expect(A.query("insert into budgets (category_id, amount_pence, kind, cycle_id) values ($1, 1, 'year_plan', '2026-12')", [cat])).rejects.toThrow();
    await expect(A.query("insert into budgets (category_id, amount_pence, kind) values ($1, 1, 'cycle')", [cat])).rejects.toThrow();
    await expect(A.query("insert into budgets (category_id, amount_pence, kind, cycle_id) values ($1, 1, 'cycle', '2026-13')", [cat])).rejects.toThrow();
    await A.query("insert into budgets (category_id, amount_pence, kind) values ($1, 1, 'year_plan')", [cat]);
    await expect(A.query("insert into budgets (category_id, amount_pence, kind) values ($1, 2, 'year_plan')", [cat])).rejects.toThrow(/unique|duplicate/i);
    await A.query("insert into budgets (category_id, amount_pence, kind, cycle_id) values ($1, 3, 'cycle', '2026-12')", [cat]);
  });

  it('cycle start day is limited to 1..28', async () => {
    await expect(A.query("insert into cycle_settings (start_day, effective_from) values (29, '2026-01-01')")).rejects.toThrow(/check constraint/);
    await expect(A.query("insert into cycle_settings (start_day, effective_from) values (0, '2026-01-01')")).rejects.toThrow(/check constraint/);
  });

  it('enumerated columns reject unknown values', async () => {
    const acct = await makeAccount(A);
    await expect(A.query("insert into statements (account_id, file_sha256, status) values ($1, 'zzz', 'bogus')", [acct])).rejects.toThrow(/check constraint/);
    await expect(A.query("insert into accounts (name, institution, kind) values ('x','bank','current')")).rejects.toThrow(/check constraint/);
  });

  it('a transaction tag pair is unique', async () => {
    const acct = await makeAccount(A);
    const st = await makeStatement(A, acct);
    const tx = await makeTransaction(A, { statementId: st, accountId: acct, amountPence: -1 });
    const tag = (await A.one<{ id: string }>("insert into tags (name) values ('unique-pair') returning id")).id;
    await A.query('insert into transaction_tags (transaction_id, tag_id) values ($1,$2)', [tx, tag]);
    await expect(A.query('insert into transaction_tags (transaction_id, tag_id) values ($1,$2)', [tx, tag])).rejects.toThrow(/unique|duplicate/i);
  });

  it('bigint pence round trip as exact JS numbers', async () => {
    const acct = await makeAccount(A);
    const st = await makeStatement(A, acct);
    const id = await makeTransaction(A, { statementId: st, accountId: acct, amountPence: -9007199254740991 });
    const r = await A.one<{ amount_pence: number }>('select amount_pence from transactions where id = $1', [id]);
    expect(r.amount_pence).toBe(-9007199254740991);
  });
});

describe('Db interface', () => {
  it('one / maybeOne enforce row counts', async () => {
    await expect(A.one('select 1 where false')).rejects.toThrow(/exactly one/);
    expect(await A.maybeOne('select 1 where false')).toBeNull();
    await expect(A.maybeOne('select * from generate_series(1,2)')).rejects.toThrow(/at most one/);
  });

  it('tx commits together and rolls back on error', async () => {
    const before = await A.one<{ n: number }>('select count(*)::bigint as n from tags');
    await expect(
      A.tx(async (t) => {
        await t.query("insert into tags (name) values ('tx-1')");
        await t.query("insert into tags (name) values ('tx-2')");
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await A.one<{ n: number }>('select count(*)::bigint as n from tags')).n).toBe(before.n);
    await A.tx(async (t) => {
      await t.query("insert into tags (name) values ('tx-ok')");
      expect(await t.tx(async (inner) => inner.query("select name from tags where name = 'tx-ok'"))).toHaveLength(1);
    });
    expect((await A.one<{ n: number }>('select count(*)::bigint as n from tags')).n).toBe(before.n + 1);
  });

  it('jsonb params accept JSON text or an object', async () => {
    const r = await A.one<{ a: unknown; b: unknown }>('select $1::jsonb as a, $2::jsonb as b', [JSON.stringify({ x: 1 }), { x: 2 }]);
    expect(r).toEqual({ a: { x: 1 }, b: { x: 2 } });
  });

  it('dates come back as ISO strings and timestamps as ISO instants', async () => {
    const r = await A.one<{ d: string; t: string }>("select '2026-12-10'::date as d, '2026-12-10 08:30:00+00'::timestamptz as t");
    expect(r.d).toBe('2026-12-10');
    expect(r.t).toBe('2026-12-10T08:30:00.000Z');
  });
});
