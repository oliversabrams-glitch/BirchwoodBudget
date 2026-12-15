/**
 * Exercises the real postgres.js implementation (pooler-compatible: prepare:false, per-request transaction with
 * `set local role` + jwt claims) against a PGlite instance exposed over the Postgres wire protocol.
 */
import { randomUUID } from 'node:crypto';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMigratedPglite } from './pglite';
import { createPostgresClient, postgresAdminDb, postgresUserDb, type PostgresClient } from './postgres';
import type { Db } from './types';

let server: PGLiteSocketServer;
let sql: PostgresClient;
let admin: Db;
let alice: Db;
let bob: Db;
let aliceId: string;
let bobId: string;
const PORT = 54000 + Math.floor(Math.random() * 1000);

beforeAll(async () => {
  const pg = await createMigratedPglite();
  server = new PGLiteSocketServer({ db: pg, port: PORT, host: '127.0.0.1' });
  await server.start();
  sql = createPostgresClient(`postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`, { max: 1 });
  admin = postgresAdminDb(sql);
  aliceId = randomUUID();
  bobId = randomUUID();
  await admin.query('insert into auth.users (id) values ($1), ($2)', [aliceId, bobId]);
  alice = postgresUserDb(sql, aliceId);
  bob = postgresUserDb(sql, bobId);
});
afterAll(async () => {
  await sql?.end();
  await server?.stop();
});

describe('postgres.js Db with RLS', () => {
  it('applies RLS per request: each user sees only their own rows', async () => {
    await alice.query("insert into accounts (name, institution, kind, mask_last4) values ('Alice acct', 'other', 'savings', '0001')");
    await bob.query("insert into accounts (name, institution, kind) values ('Bob acct', 'other', 'savings')");
    expect((await alice.query<{ name: string }>('select name from accounts')).map((r) => r.name)).toEqual(['Alice acct']);
    expect((await bob.query<{ name: string }>('select name from accounts')).map((r) => r.name)).toEqual(['Bob acct']);
  });
  it('the role/claims do not leak between requests on the same pooled connection', async () => {
    // max: 1, so these share one connection. The admin call afterwards must still be the connection owner.
    await alice.query('select 1');
    const roles = await admin.query<{ r: string }>('select current_user as r');
    expect(roles[0].r).not.toBe('authenticated');
    expect(await admin.query('select id from accounts')).toHaveLength(2);
  });
  it('rejects writes for another owner', async () => {
    await expect(
      bob.query("insert into accounts (name, institution, kind, owner_id) values ('x','other','savings',$1)", [aliceId]),
    ).rejects.toThrow(/row-level security/);
  });
  it('tx is atomic and rolls back on error', async () => {
    await expect(alice.tx(async (t) => {
      await t.query("insert into tags (name) values ('t1')");
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(await alice.query('select 1 from tags')).toHaveLength(0);
    await alice.tx(async (t) => { await t.query("insert into tags (name) values ('t2')"); });
    expect(await alice.query('select 1 from tags')).toHaveLength(1);
  });
  it('returns bigint as numbers, dates and timestamps as strings, and accepts arrays and jsonb text', async () => {
    const r = await alice.one<{ b: number; d: string; t: string; j: { a: number }; n: number }>(
      "select 9007199254740991::bigint as b, '2026-12-10'::date as d, '2026-12-10 08:30:00+00'::timestamptz as t, $1::jsonb as j, count(*) filter (where x = any($2::int[]))::bigint as n from generate_series(1,3) x",
      [JSON.stringify({ a: 1 }), [1, 2]],
    );
    expect(r).toEqual({ b: 9007199254740991, d: '2026-12-10', t: '2026-12-10T08:30:00.000Z', j: { a: 1 }, n: 2 });
  });
  it('import_audit stays append-only through the real driver', async () => {
    await alice.query("insert into import_audit (event) values ('x')");
    await expect(alice.query("update import_audit set event = 'y'")).rejects.toThrow(/permission denied/);
  });
});
