import type { Db } from '@/lib/db/types';

/**
 * Runs `fn` inside a read-only transaction. Every database call the agent makes goes through this, so a bug (or a
 * model that finds a way to ask for something odd) cannot write: Postgres itself refuses.
 */
export async function readOnly<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    await t.query('set transaction read only');
    return fn(t);
  });
}
