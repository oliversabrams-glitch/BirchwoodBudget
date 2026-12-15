import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './db';

/**
 * Discovers every table in `public` (including tables added by later lanes) and checks the
 * owner-only RLS contract structurally. Lanes still write behavioural isolation tests for their tables.
 */
let db: TestDb;
beforeAll(async () => { db = await createTestDb(); });
afterAll(async () => { await db.pg.close(); });

const IGNORED = new Set(['birchwood_migrations']);

async function publicTables(): Promise<{ relname: string; relrowsecurity: boolean }[]> {
  const rows = await db.query<{ relname: string; relrowsecurity: boolean }>(
    "select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r'",
  );
  return rows.filter((r) => !IGNORED.has(r.relname));
}

describe('every public table (auto-discovered)', () => {
  it('has RLS enabled', async () => {
    const tables = await publicTables();
    expect(tables.length).toBeGreaterThanOrEqual(21);
    for (const t of tables) expect(t.relrowsecurity, `RLS on ${t.relname}`).toBe(true);
  });

  it('has id, owner_id and created_at, and owner_id defaults to auth.uid()', async () => {
    for (const t of await publicTables()) {
      const cols = await db.query<{ column_name: string; column_default: string | null; is_nullable: string }>(
        "select column_name, column_default, is_nullable from information_schema.columns where table_schema = 'public' and table_name = $1",
        [t.relname],
      );
      const names = cols.map((c) => c.column_name);
      expect(names, t.relname).toEqual(expect.arrayContaining(['id', 'owner_id', 'created_at']));
      const owner = cols.find((c) => c.column_name === 'owner_id')!;
      expect(owner.is_nullable, `${t.relname}.owner_id not null`).toBe('NO');
      expect(owner.column_default ?? '', `${t.relname}.owner_id default`).toMatch(/auth\.uid\(\)/);
    }
  });

  it('has at least one policy, and every policy is scoped to owner_id = auth.uid()', async () => {
    for (const t of await publicTables()) {
      const pols = await db.query<{ qual: string | null; with_check: string | null }>(
        "select qual, with_check from pg_policies where schemaname = 'public' and tablename = $1",
        [t.relname],
      );
      expect(pols.length, `policies on ${t.relname}`).toBeGreaterThan(0);
      for (const p of pols) {
        const text = `${p.qual ?? ''} ${p.with_check ?? ''}`;
        expect(text, `${t.relname} policy`).toMatch(/owner_id/);
        expect(text, `${t.relname} policy`).toMatch(/auth\.uid\(\)/);
      }
    }
  });

  it('stores every *_pence column as bigint', async () => {
    const rows = await db.query<{ table_name: string; column_name: string; data_type: string }>(
      "select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' and column_name like '%pence'",
    );
    for (const r of rows) expect(r.data_type, `${r.table_name}.${r.column_name}`).toBe('bigint');
  });
});
