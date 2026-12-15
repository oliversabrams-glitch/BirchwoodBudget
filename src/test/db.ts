/** Test helpers: in-memory PGlite with the Supabase shim and every migration applied. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { adminDb, createMigratedPglite, userDb } from '@/lib/db/pglite';
import type { Db } from '@/lib/db/types';

/** Superuser Db (bypasses RLS) plus the underlying PGlite. Use `asUser` for anything that should respect RLS. */
export type TestDb = Db & { pg: PGlite };

export async function createTestDb(): Promise<TestDb> {
  const pg = await createMigratedPglite();
  return Object.assign(adminDb(pg), { pg });
}

/** A Db that runs every call as `userId` under RLS (role `authenticated`), exactly like Supabase. */
export function asUser(db: TestDb, userId: string): Db {
  return userDb(db.pg, userId);
}

/** Insert a user into the auth.users shim and return its id. */
export async function createUser(db: Db, id: string = randomUUID(), email = `${id.slice(0, 8)}@example.test`): Promise<string> {
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
  return id;
}
