import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRules, listReviewQueue, listTags, suggestCategories } from '@/features/categorise/api';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, type TestDb } from '@/test/db';
import { DEMO_USER_ID } from '../constants';
import { ensureDemoUser, seedDemo } from '../seed';

let root: TestDb;
let db: Db;
beforeAll(async () => {
  root = await createTestDb();
  await ensureDemoUser(root, DEMO_USER_ID);
  db = asUser(root, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => { await root.pg.close(); });

describe('lane B demo seed (sample data)', () => {
  it('adds learned rules that point at real demo categories and sub-categories', async () => {
    const rules = await listRules(db);
    expect(rules.length).toBeGreaterThanOrEqual(3);
    expect(rules.every((r) => r.source === 'learned')).toBe(true);
    expect(rules.find((r) => r.pattern === 'Corner Pantry')).toMatchObject({ categoryName: 'Groceries', subcategoryName: 'Top-up shops' });
  });
  it('rules apply to demo merchants, and unknown merchants stay unmatched', async () => {
    const [hit, miss] = await suggestCategories(db, [
      { description: 'CORNER PANTRY', merchant: 'Corner Pantry' },
      { description: 'CARD PAYMENT TO THE COFFEE HATCH', merchant: 'The Coffee Hatch' },
    ]);
    expect(hit.categoryId).not.toBeNull();
    expect(miss.categoryId).toBeNull();
  });
  it('keeps the three staged items in the review queue and shows the existing tags with use counts', async () => {
    expect(await listReviewQueue(db)).toHaveLength(3);
    const tags = await listTags(db);
    expect(tags.map((t) => t.name).sort()).toEqual(['family', 'gift', 'treat']);
    expect(tags.every((t) => t.uses > 0)).toBe(true);
  });
});
