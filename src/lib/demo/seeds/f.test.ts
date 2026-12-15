import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listSubscriptions, subscriptionTotals } from '@/features/subscriptions/repo';
import { detectSubscriptions } from '@/features/subscriptions/api';
import { listStoredPointers } from '@/features/insights/repo';
import { DEMO_TODAY } from '@/lib/cycles';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, type TestDb } from '@/test/db';
import { DEMO_USER_ID } from '../constants';
import { ensureDemoUser, seedDemo } from '../seed';

let root: TestDb;
let db: Db;

beforeAll(async () => {
  expect(DEMO_TODAY).toBe('2026-12-10');
  process.env.DEMO_MODE = '1'; // todayIso() is the fixed demo date, as in the running demo
  root = await createTestDb();
  await ensureDemoUser(root, DEMO_USER_ID);
  db = asUser(root, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => {
  delete process.env.DEMO_MODE;
  await root.pg.close();
});

describe('lane F demo seed (sample data)', () => {
  it('has the seven sample subscriptions with the mock-up totals and flags; other recurring charges are ignored', async () => {
    const all = await listSubscriptions(db);
    const ignored = all.filter((s) => s.status === 'ignored').map((s) => s.merchant);
    expect(ignored).toEqual(expect.arrayContaining(['Oakfield Mortgage', 'Sample Borough Council', 'Hearthguard Insurance']));
    const subs = all.filter((s) => s.status !== 'ignored');
    expect(subs).toHaveLength(7);
    expect(subscriptionTotals(subs)).toMatchObject({ annualPence: 131916, counted: 7 });
    const flags = (m: string) => subs.find((s) => s.merchant === m)?.flags.map((f) => f.kind);
    expect(flags('StreamBox')).toEqual(['price_rise']);
    expect(flags('AudioBooks Plus')).toEqual(['duplicate']);
    expect(flags('ShowTime+')).toEqual(['new']);
    expect(flags('TuneStream')).toEqual([]);
  });

  it('detection on the demo ledger adds nothing and breaks nothing (idempotent against seeded rows)', async () => {
    const before = await db.one<{ n: number }>('select count(*)::int n from subscriptions');
    await detectSubscriptions(db);
    await detectSubscriptions(db);
    expect((await db.one<{ n: number }>('select count(*)::int n from subscriptions')).n).toBe(before.n);
    const after = await listSubscriptions(db);
    expect(after.filter((s) => s.status !== 'ignored')).toHaveLength(7);
    expect(after).toHaveLength(before.n);
  });

  it('stores insight pointers for the demo user', async () => {
    const ps = await listStoredPointers(db);
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) {
      expect(Number.isInteger(p.annualSavingPence)).toBe(true);
      expect(p.href).toMatch(/^\/query\?/);
    }
  });
});
