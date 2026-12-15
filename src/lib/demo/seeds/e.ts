import type { Db } from '@/lib/db/types';

/**
 * Demo seed for One-offs and Loans (SAMPLE data from the mock-up, shown under the demo "Sample data" badge).
 * The four pots and three loans come from the core seed; this adds the mock-up's "Car service and MOT": a £450
 * one-off due 14 January 2027 with no pot behind it, which drives the Home warning and the watch list.
 * Deterministic ids so re-seeding is stable.
 */
export async function seed(db: Db, userId: string): Promise<void> {
  await db.query(
    `insert into oneoff_items (id, owner_id, name, amount_pence, due_on)
     values ('5e0e0e00-0000-4000-8000-0000000000e1', $1, 'Car service and MOT', 45000, '2027-01-14')
     on conflict (id) do nothing`,
    [userId],
  );
}
