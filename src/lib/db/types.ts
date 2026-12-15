/** Database access interface. Two implementations: PGlite (tests, demo) and postgres.js (Supabase). */

export type Row = Record<string, unknown>;

export interface Db {
  /** Run a parameterised statement ($1, $2, ...). Returns all rows. */
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Exactly one row, else throws. */
  one<T = Row>(sql: string, params?: unknown[]): Promise<T>;
  /** Zero or one row (null when none); throws on more than one. */
  maybeOne<T = Row>(sql: string, params?: unknown[]): Promise<T | null>;
  /** Run `fn` in a single transaction (rolled back if it throws). The Db passed to `fn` is bound to it. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

/**
 * Build a Db from a raw `query` runner and a `tx` runner.
 * `tx` receives a callback that is given a `query` function bound to the transaction.
 */
export function makeDb(impl: {
  query: (sql: string, params?: unknown[]) => Promise<Row[]>;
  tx: <T>(fn: (query: (sql: string, params?: unknown[]) => Promise<Row[]>) => Promise<T>) => Promise<T>;
}): Db {
  const db: Db = {
    query: (sql, params) => impl.query(sql, params) as Promise<never>,
    async one<T>(sql: string, params?: unknown[]) {
      const rows = (await impl.query(sql, params)) as T[];
      if (rows.length !== 1) throw new Error(`Expected exactly one row, got ${rows.length}`);
      return rows[0];
    },
    async maybeOne<T>(sql: string, params?: unknown[]) {
      const rows = (await impl.query(sql, params)) as T[];
      if (rows.length > 1) throw new Error(`Expected at most one row, got ${rows.length}`);
      return rows[0] ?? null;
    },
    tx: (fn) => impl.tx((query) => fn(makeBoundDb(query))),
  };
  return db;
}

/** A Db whose calls all run on an already-open transaction; nested `tx` just runs inline. */
function makeBoundDb(query: (sql: string, params?: unknown[]) => Promise<Row[]>): Db {
  const db: Db = {
    query: (sql, params) => query(sql, params) as Promise<never>,
    async one<T>(sql: string, params?: unknown[]) {
      const rows = (await query(sql, params)) as T[];
      if (rows.length !== 1) throw new Error(`Expected exactly one row, got ${rows.length}`);
      return rows[0];
    },
    async maybeOne<T>(sql: string, params?: unknown[]) {
      const rows = (await query(sql, params)) as T[];
      if (rows.length > 1) throw new Error(`Expected at most one row, got ${rows.length}`);
      return rows[0] ?? null;
    },
    tx: (fn) => fn(db),
  };
  return db;
}

/** bigint -> JS number (pence are safe integers; anything else throws rather than losing precision). */
export function parseBigint(v: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError(`bigint ${v} is outside the safe integer range`);
  return n;
}

/** Postgres timestamptz text (e.g. '2026-12-15 14:59:26.23+00') -> ISO 8601 string in UTC. */
export function parseTimestamptz(v: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(v);
  if (!m) return v;
  let tz = m[3] ?? 'Z';
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00';
  else if (/^[+-]\d{4}$/.test(tz)) tz = `${tz.slice(0, 3)}:${tz.slice(3)}`;
  const d = new Date(`${m[1]}T${m[2]}${tz}`);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
}

/** SQL that sets the per-request identity so RLS applies exactly as in Supabase. */
export const SET_ROLE_SQL = 'set local role authenticated';
export const SET_CLAIMS_SQL = "select set_config('request.jwt.claims', $1, true)";
export function claimsFor(userId: string): string {
  return JSON.stringify({ sub: userId, role: 'authenticated' });
}
