/** Shared CLI plumbing for the one-off importers. Dry run is the default; `--apply` writes. No network access. */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createPostgresClient, postgresUserDb, type PostgresClient } from '../../src/lib/db/postgres';
import type { Db } from '../../src/lib/db/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CommonArgs {
  apply: boolean;
  userId: string;
  file: string;
  values: Record<string, string | boolean | undefined>;
}

export function parseCommon(
  argv: string[],
  usage: string,
  extra: Record<string, { type: 'string' | 'boolean' }> = {},
): CommonArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean' },
        apply: { type: 'boolean' },
        user: { type: 'string' },
        help: { type: 'boolean' },
        ...extra,
      },
    });
  } catch (e) {
    die(`${e instanceof Error ? e.message : 'bad arguments'}\n${usage}`);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(usage);
    process.exit(0);
  }
  if (values.apply && values['dry-run']) die('Choose either --dry-run or --apply, not both.');
  if (!values.user || !UUID.test(values.user)) die(`--user <uuid> is required (the id of the signed-in owner).\n${usage}`);
  if (positionals.length !== 1) die(`Expected exactly one file or folder path.\n${usage}`);
  return { apply: values.apply === true, userId: values.user, file: positionals[0], values };
}

export function die(message: string): never {
  console.error(message);
  process.exit(2);
}

export async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return die('Cannot read that file. Check the path.');
  }
}

/** Opens the user-bound Db from DATABASE_URL (environment only). RLS applies as that user. */
export async function withDb<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) die('DATABASE_URL is not set (environment variable only; never put it in a file in the repo).');
  const sql: PostgresClient = createPostgresClient(url, { max: 1 });
  try {
    return await fn(postgresUserDb(sql, userId));
  } finally {
    await sql.end();
  }
}
