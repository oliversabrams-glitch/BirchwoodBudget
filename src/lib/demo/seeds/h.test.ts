import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadNeedsYou } from '@/features/agent/needs';
import { latestRecap } from '@/features/agent/recap';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, type TestDb } from '@/test/db';
import { DEMO_USER_ID } from '../constants';
import { ensureDemoUser, seedDemo } from '../seed';

let root: TestDb;
let db: Db;

beforeAll(async () => {
  process.env.DEMO_MODE = '1';
  root = await createTestDb();
  await ensureDemoUser(root, DEMO_USER_ID);
  db = asUser(root, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => {
  delete process.env.DEMO_MODE;
  await root.pg.close();
});

describe('lane H demo seed (sample data)', () => {
  it('has a sample recap for the last closed cycle, computed from the seeded ledger', async () => {
    const r = (await latestRecap(db))!;
    expect(r.cycleId).toBe('2026-11');
    expect(r.sample).toBe(true);
    expect(r.prose).toMatch(/^Sample recap\./);
    expect(r.facts.spentPence).toBeGreaterThan(0);
  });

  it('has one pending, unapplied rule proposal that shows in Needs you', async () => {
    const p = await db.query<{ status: string }>("select status from agent_proposals where kind = 'category_rule'");
    expect(p).toEqual([{ status: 'pending' }]);
    expect(await db.query("select 1 from category_rules where source = 'agent'")).toEqual([]);
    const needs = await loadNeedsYou(db, '2026-12-10');
    expect(needs.filter((n) => n.kind === 'proposal')).toHaveLength(1);
    expect(needs.map((n) => n.kind)).toEqual(expect.arrayContaining(['one_off', 'over_budget', 'subscription']));
    expect(needs.find((n) => n.kind === 'over_budget')!.text).toBe('Shopping was £79.00 over budget in Nov 2026');
  });
});
