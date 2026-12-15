import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadMigrations } from './migrations';
import { runMigrations } from './migrate';
import { newPglite } from './pglite';
import { createPostgresClient, type PostgresClient } from './postgres';
import { SUPABASE_SHIM_SQL } from './shim';

let server: PGLiteSocketServer;
let sql: PostgresClient;
const PORT = 55000 + Math.floor(Math.random() * 1000);

beforeAll(async () => {
  const pg = newPglite();
  await pg.waitReady;
  await pg.exec(SUPABASE_SHIM_SQL);
  server = new PGLiteSocketServer({ db: pg, port: PORT, host: '127.0.0.1' });
  await server.start();
  sql = createPostgresClient(`postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`, { max: 1 });
});
afterAll(async () => {
  await sql?.end();
  await server?.stop();
});

describe('runMigrations', () => {
  it('applies every file once, in order, and records them', async () => {
    const all = loadMigrations().map((m) => m.name);
    expect(await runMigrations(sql)).toEqual(all);
    const rows = await sql.unsafe('select name from birchwood_migrations order by name');
    expect(rows.map((r) => r.name)).toEqual(all);
    expect((await sql.unsafe("select to_regclass('public.transactions') as t"))[0].t).toBe('transactions');
  });
  it('is a no-op the second time', async () => {
    expect(await runMigrations(sql)).toEqual([]);
  });
  it('applies only the new file when one is added', async () => {
    const extra = { name: '0900_test_extra.sql', sql: 'create table public.mig_extra (id int);' };
    expect(await runMigrations(sql, [...loadMigrations(), extra])).toEqual(['0900_test_extra.sql']);
  });
  it('refuses a migration that changed after it was applied (history is never rewritten)', async () => {
    const changed = loadMigrations().map((m, i) => (i === 0 ? { ...m, sql: `${m.sql}\n-- edited` } : m));
    await expect(runMigrations(sql, changed)).rejects.toThrow(/changed after it was applied/);
  });
  it('rolls back a failing migration and does not record it', async () => {
    const bad = { name: '0901_bad.sql', sql: 'create table public.mig_half (id int); select 1/0;' };
    await expect(runMigrations(sql, [...loadMigrations(), bad])).rejects.toThrow();
    expect((await sql.unsafe("select to_regclass('public.mig_half') as t"))[0].t).toBeNull();
    expect(await sql.unsafe("select 1 from birchwood_migrations where name = '0901_bad.sql'")).toHaveLength(0);
  });
});
