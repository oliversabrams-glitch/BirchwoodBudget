/**
 * Applies supabase/migrations/*.sql in order to DATABASE_URL, tracking applied files in `birchwood_migrations`.
 * Usage: DATABASE_URL=... pnpm db:migrate
 */
import { runMigrations } from '../src/lib/db/migrate';
import { createPostgresClient } from '../src/lib/db/postgres';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  const sql = createPostgresClient(url, { max: 1 });
  try {
    const applied = await runMigrations(sql);
    for (const n of applied) console.log(`applied ${n}`);
    console.log(applied.length ? `${applied.length} migration(s) applied` : 'up to date');
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
