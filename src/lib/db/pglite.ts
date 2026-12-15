/**
 * PGlite-backed Db: used by tests and by DEMO_MODE. Real Postgres semantics in-process (WASM).
 * Never import this from client components.
 */
import { PGlite } from '@electric-sql/pglite';
import { loadMigrations } from './migrations';
import { SUPABASE_SHIM_SQL } from './shim';
import {
  SET_CLAIMS_SQL, SET_ROLE_SQL, claimsFor, makeDb, parseBigint, parseTimestamptz, type Db, type Row,
} from './types';

export function newPglite(): PGlite {
  return new PGlite({
    parsers: {
      20: (v: string) => parseBigint(v), // int8 -> number
      1082: (v: string) => v, // date -> 'YYYY-MM-DD'
      1184: (v: string) => parseTimestamptz(v), // timestamptz -> ISO string
    },
  });
}

/** A fresh in-memory database with the Supabase shim and all migrations applied. */
export async function createMigratedPglite(): Promise<PGlite> {
  const pg = newPglite();
  await pg.waitReady;
  await pg.exec(SUPABASE_SHIM_SQL);
  for (const m of loadMigrations()) {
    try {
      await pg.exec(m.sql);
    } catch (e) {
      throw new Error(`Migration ${m.name} failed: ${(e as Error).message}`);
    }
  }
  return pg;
}

type Runner = Pick<PGlite, 'query'>;

function runnerQuery(r: Runner) {
  return async (sql: string, params?: unknown[]): Promise<Row[]> => (await r.query<Row>(sql, params)).rows;
}

/** Superuser Db: bypasses RLS. For setup, migrations and seeding only. */
export function adminDb(pg: PGlite): Db {
  return makeDb({
    query: runnerQuery(pg),
    tx: (fn) => pg.transaction((tx) => fn(runnerQuery(tx))),
  });
}

/** Db that runs EVERY call as `userId` under RLS (role `authenticated`, jwt claims set), like Supabase. */
export function userDb(pg: PGlite, userId: string): Db {
  const claims = claimsFor(userId);
  return makeDb({
    // Each standalone call gets its own transaction so `set local` cannot leak to another caller.
    query: (sql, params) =>
      pg.transaction(async (tx) => {
        await tx.query(SET_ROLE_SQL);
        await tx.query(SET_CLAIMS_SQL, [claims]);
        return (await tx.query<Row>(sql, params)).rows;
      }),
    tx: (fn) =>
      pg.transaction(async (tx) => {
        await tx.query(SET_ROLE_SQL);
        await tx.query(SET_CLAIMS_SQL, [claims]);
        return fn(runnerQuery(tx));
      }),
  });
}
