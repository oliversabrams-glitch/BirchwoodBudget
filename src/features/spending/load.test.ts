import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_USER_ID } from '@/lib/demo/constants';
import { ensureDemoUser, seedDemo } from '@/lib/demo/seed';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, type TestDb } from '@/test/db';
import { getBucketTotalsByCycle } from './api';
import { loadSpendingData } from './load';

let root: TestDb;
let db: Db;
beforeAll(async () => {
  root = await createTestDb();
  await ensureDemoUser(root, DEMO_USER_ID);
  db = asUser(root, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => { await root.pg.close(); });

// Sample (demo seed) data only.
describe('loadSpendingData on the demo seed', () => {
  it('shows 12 cycles ending at the last closed cycle with transfers and income left out', async () => {
    const d = await loadSpendingData(db);
    expect(d.lastClosedId).toBe('2026-11');
    expect(d.history.cycles.map((c) => c.id)).toEqual([
      '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
    ]);
    const names = d.history.categories.map((c) => c.name);
    expect(names).not.toContain('Income');
    expect(names).not.toContain('Transfers');
    const groceries = d.history.categories.find((c) => c.name === 'Groceries')!;
    expect(groceries.perCycle[11]).toBe(74200); // the mock-up's sample November figure, £742
    expect(groceries.subs.reduce((a, s) => a + s.perCycle[11], 0)).toBe(74200);
    for (let i = 0; i < 12; i++) {
      expect(d.history.categories.reduce((a, c) => a + c.perCycle[i], 0)).toBe(d.history.cycleTotals[i]);
    }
  });

  it('feeds the same totals to Home via getBucketTotalsByCycle', async () => {
    const d = await loadSpendingData(db);
    const t = await getBucketTotalsByCycle(db, ['2026-11']);
    const sum = t.reduce((a, r) => a + r.spentPence, 0);
    expect(sum).toBe(d.history.cycleTotals[11] - (d.history.bucketTotals.uncategorised[11] ?? 0));
    expect(t.find((r) => r.bucket === 'flexible')!.spentPence).toBe(d.history.bucketTotals.flexible[11]);
  });
});
