import type { Db } from '@/lib/db/types';

/** Demo seed extension for this lane. The owning lane fills this in; it is called after the core seed. */
export async function seed(db: Db, userId: string): Promise<void> {
  void db;
  void userId;
}
