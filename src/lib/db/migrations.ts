import fs from 'node:fs';
import path from 'node:path';

export interface MigrationFile {
  name: string;
  sql: string;
}

export function migrationsDir(): string {
  return process.env.MIGRATIONS_DIR ?? path.join(process.cwd(), 'supabase', 'migrations');
}

/** All `*.sql` migrations, sorted by file name (numeric prefix gives the order). */
export function loadMigrations(dir: string = migrationsDir()): MigrationFile[] {
  // The migration files are included in the server trace explicitly (next.config.ts outputFileTracingIncludes),
  // so the bundler is told not to trace the whole project for these dynamic paths.
  return fs
    .readdirSync(/* turbopackIgnore: true */ dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(/* turbopackIgnore: true */ dir, name), 'utf8') }));
}
