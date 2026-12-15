import 'server-only';
import { configState } from '@/lib/config';
import { DEMO_USER_ID } from '@/lib/demo/constants';
import type { Db } from './types';

export class NotConfiguredError extends Error {
  constructor(public missing: string[]) {
    super(`Not configured: set ${missing.join(', ')} (or DEMO_MODE=1)`);
    this.name = 'NotConfiguredError';
  }
}
export class NotAuthenticatedError extends Error {
  constructor() {
    super('Not signed in');
    this.name = 'NotAuthenticatedError';
  }
}

type Globals = typeof globalThis & { __birchwoodDemoDb?: Promise<Db>; __birchwoodSql?: unknown };
const g = globalThis as Globals;

/** One process-wide PGlite, migrated and seeded once, bound to the fixed demo user. */
async function demoDb(): Promise<Db> {
  g.__birchwoodDemoDb ??= (async () => {
    const [{ adminDb, createMigratedPglite, userDb }, { ensureDemoUser, seedDemo }] = await Promise.all([
      import('./pglite'),
      import('@/lib/demo/seed'),
    ]);
    const pg = await createMigratedPglite();
    await ensureDemoUser(adminDb(pg), DEMO_USER_ID);
    const db = userDb(pg, DEMO_USER_ID);
    await seedDemo(db, DEMO_USER_ID);
    return db;
  })();
  return g.__birchwoodDemoDb;
}

/**
 * The Db for the current request, bound to the signed-in user so RLS applies.
 * Demo mode: the sample-data PGlite. Throws NotConfiguredError / NotAuthenticatedError otherwise.
 */
export async function getDb(): Promise<Db> {
  const state = configState();
  if (state.mode === 'demo') return demoDb();
  if (state.mode === 'unconfigured') throw new NotConfiguredError(state.missing);

  const { createSupabaseServerClient } = await import('@/lib/supabase/server');
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new NotAuthenticatedError();

  const { createPostgresClient, postgresUserDb } = await import('./postgres');
  const sql = (g.__birchwoodSql ??= createPostgresClient(process.env.DATABASE_URL!)) as ReturnType<typeof createPostgresClient>;
  return postgresUserDb(sql, data.user.id);
}

/** Current user id and email for display, or null (demo mode returns the demo user). */
export async function getCurrentUser(): Promise<{ id: string; email: string | null } | null> {
  const state = configState();
  if (state.mode === 'demo') return { id: DEMO_USER_ID, email: null };
  if (state.mode === 'unconfigured') return null;
  const { createSupabaseServerClient } = await import('@/lib/supabase/server');
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
}
