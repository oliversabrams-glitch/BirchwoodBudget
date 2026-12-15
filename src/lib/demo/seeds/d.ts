import type { Db } from '@/lib/db/types';

/**
 * Demo seed extension for the Budget lane.
 *
 * Nothing to add: the core seed already writes the sample year plan (11 category budgets, 6,200 a cycle, sample data from
 * the mock-up). No per-cycle override is seeded because the core seed test asserts the budgets are exactly the 11 year-plan rows.
 */
export async function seed(db: Db, userId: string): Promise<void> {
  void db;
  void userId;
}
