import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '@/test/db';
import { loadHome } from './load';

let db: TestDb;
beforeAll(async () => { db = await createTestDb(); });
afterAll(async () => { await db.pg.close(); });

describe('loadHome on an empty ledger', () => {
  it('uses the last closed cycle and shows every block as unknown or empty, never invented', async () => {
    const h = await loadHome(db, '2026-12-10');
    expect(h.cycle.id).toBe('2026-11');
    expect(h.nextCycleId).toBe('2026-12');
    expect(h.hero.state).toBe('unknown');
    expect(h.safeToSpendPence).toBeNull();
    expect(h.intoPotsPence).toBe(0); // no pots set up: nothing goes into pots
    expect(h.loansLeftPence).toBe(0); // no loans recorded
    expect(h.bucketBars).toEqual([]);
    expect(h.warning).toBeNull();
    expect(h.pointers).toEqual([]);
    expect(h.upcoming).toEqual([]);
    expect(h.trend).toHaveLength(12);
    expect(h.trend.every((c) => c.noData)).toBe(true);
    expect(h.trend[11].cycleId).toBe('2026-11');
  });
});
