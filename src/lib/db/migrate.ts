import { createHash } from 'node:crypto';
import { loadMigrations, type MigrationFile } from './migrations';
import type { PostgresClient } from './postgres';

/**
 * Applies migrations in order, each in its own transaction, recording them in `birchwood_migrations`.
 * Applied files are never re-run, and a file whose content changed after it was applied is an error
 * (binding rule 4: additive only, history is never rewritten). Returns the names applied this run.
 */
export async function runMigrations(sql: PostgresClient, migrations: MigrationFile[] = loadMigrations()): Promise<string[]> {
  await sql.unsafe(`create table if not exists birchwood_migrations (
    name text primary key, sha256 text not null, applied_at timestamptz not null default now())`);
  // RLS with no policies: invisible to the Supabase API roles (anon/authenticated); the owner (migration runner) bypasses it.
  await sql.unsafe('alter table birchwood_migrations enable row level security');
  const done = new Map((await sql.unsafe('select name, sha256 from birchwood_migrations')).map((r) => [String(r.name), String(r.sha256)]));
  const applied: string[] = [];
  for (const m of migrations) {
    const sha = createHash('sha256').update(m.sql).digest('hex');
    const prior = done.get(m.name);
    if (prior) {
      if (prior !== sha) throw new Error(`Migration ${m.name} was changed after it was applied. Migrations are immutable: add a new file.`);
      continue;
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(m.sql);
      await tx.unsafe('insert into birchwood_migrations (name, sha256) values ($1, $2)', [m.name, sha] as never[]);
    });
    applied.push(m.name);
  }
  return applied;
}
