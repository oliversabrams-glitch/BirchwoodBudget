/** Test helpers for the importer tests (synthetic data only). */
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeCategory } from '@/test/factories';
import type { Db } from '@/lib/db/types';

export async function setup(names: string[] = ['Groceries', 'Utilities', 'Dining']): Promise<{ root: TestDb; db: Db; userId: string; cats: Record<string, string> }> {
  const root = await createTestDb();
  const userId = await createUser(root);
  const db = asUser(root, userId);
  const cats: Record<string, string> = {};
  for (const n of names) cats[n] = await makeCategory(db, { name: n, bucket: 'flexible' });
  return { root, db, userId, cats };
}

export const count = async (db: Db, table: string): Promise<number> =>
  (await db.one<{ n: number }>(`select count(*)::int as n from ${table}`)).n;
