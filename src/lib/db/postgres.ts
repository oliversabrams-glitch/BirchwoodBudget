/**
 * Postgres (Supabase pooler) Db using postgres.js. Server only.
 *
 * Each request runs in ONE transaction with `set local role authenticated` and the JWT claims set, so RLS
 * applies exactly as it does through Supabase. `prepare: false` is required for the transaction-mode pooler.
 */
import postgres from 'postgres';
import {
  SET_CLAIMS_SQL, SET_ROLE_SQL, claimsFor, makeDb, parseBigint, parseTimestamptz, type Db, type Row,
} from './types';

const jsonParam = (x: unknown): string => (typeof x === 'string' ? x : JSON.stringify(x));

export type PostgresClient = ReturnType<typeof createPostgresClient>;

export function createPostgresClient(url: string, opts: { max?: number } = {}) {
  return postgres(url, {
    prepare: false,
    max: opts.max ?? 5,
    idle_timeout: 20,
    types: {
      // A string passed for a json/jsonb parameter is already JSON text: send it as is (postgres.js would
      // otherwise JSON-encode it a second time). Objects are stringified. Same behaviour as the PGlite driver.
      json: { to: 114, from: [114, 3802], serialize: jsonParam, parse: (x: string) => JSON.parse(x) },
      jsonb: { to: 3802, from: [], serialize: jsonParam, parse: (x: string) => JSON.parse(x) },
      bigint: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => parseBigint(x) },
      date: { to: 1082, from: [1082], serialize: (x: unknown) => String(x), parse: (x: string) => x },
      timestamptz: { to: 1184, from: [1184], serialize: (x: unknown) => String(x), parse: (x: string) => parseTimestamptz(x) },
    },
  });
}

/** The slice of a postgres.js transaction we use. */
type TxSql = { unsafe(query: string, params?: never[]): PromiseLike<unknown> };

function txQuery(tx: TxSql) {
  return async (sql: string, params: unknown[] = []): Promise<Row[]> =>
    (await tx.unsafe(sql, params as never[])) as Row[];
}

async function enterUser(tx: TxSql, userId: string): Promise<void> {
  await tx.unsafe(SET_ROLE_SQL);
  await tx.unsafe(SET_CLAIMS_SQL, [claimsFor(userId)] as never[]);
}

/** A Db bound to `userId`: every call (or `tx` block) is one transaction under RLS. */
export function postgresUserDb(sql: PostgresClient, userId: string): Db {
  return makeDb({
    query: (text, params) =>
      sql.begin(async (tx) => {
        await enterUser(tx, userId);
        return txQuery(tx)(text, params);
      }) as Promise<Row[]>,
    tx: (fn) =>
      sql.begin(async (tx) => {
        await enterUser(tx, userId);
        return fn(txQuery(tx));
      }) as never,
  });
}

/** Un-scoped Db (the connection's own role). Used only by the migration script. */
export function postgresAdminDb(sql: PostgresClient): Db {
  return makeDb({
    query: async (text, params = []) => (await sql.unsafe(text, params as never[])) as unknown as Row[],
    tx: (fn) => sql.begin((tx) => fn(txQuery(tx))) as never,
  });
}
