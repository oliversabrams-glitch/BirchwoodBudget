import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cyclesLeft, perCyclePence, projectedSaved } from './calc';
import { getComingUp, getOneOffWarnings, getPotsSummary, planCycleAroundWarning } from './api';
import { addContribution, archivePot, createItem, createPot } from './repo';
import { createTestDb, asUser, createUser, type TestDb } from '@/test/db';
import type { Db } from '@/lib/db/types';
import { createLoan } from '@/features/loans/repo';


describe('per-cycle maths', () => {
  it('rounds UP to the whole penny so the target is met', () => {
    expect(perCyclePence(10000, 3)).toBe(3334); // 3333.33.. -> 3334
    expect(perCyclePence(10000, 3) * 3).toBeGreaterThanOrEqual(10000);
    expect(perCyclePence(9000, 3)).toBe(3000); // exact stays exact
    expect(perCyclePence(1, 7)).toBe(1);
  });
  it('due now (0 cycles left) shows the whole remaining amount; nothing remaining shows 0', () => {
    expect(perCyclePence(45000, 0)).toBe(45000);
    expect(perCyclePence(0, 0)).toBe(0);
    expect(perCyclePence(-5, 3)).toBe(0);
  });
  it('counts cycles from the current one up to (not including) the due cycle, across a year end', () => {
    expect(cyclesLeft('2026-12', '2027-03')).toBe(3);
    expect(cyclesLeft('2026-11', '2027-02')).toBe(3);
    expect(cyclesLeft('2026-12', '2026-12')).toBe(0);
    expect(cyclesLeft('2026-12', '2026-10')).toBe(0);
    expect(cyclesLeft('2026-12', '2027-12')).toBe(12);
  });
  it('projects from the last recorded contribution only', () => {
    expect(projectedSaved(500, [], '2026-12', '2027-03')).toBe(500);
    const c = [{ cycleId: '2026-10', amountPence: 100 }, { cycleId: '2026-11', amountPence: 200 }];
    expect(projectedSaved(1000, c, '2026-12', '2027-03')).toBe(1000 + 3 * 200);
    // current cycle already contributed (and so already in saved): only the later cycles are projected
    expect(projectedSaved(1000, [...c, { cycleId: '2026-12', amountPence: 200 }], '2026-12', '2027-03')).toBe(1000 + 2 * 200);
  });
});

let admin: TestDb;
beforeAll(async () => { admin = await createTestDb(); });
afterAll(async () => { await admin.pg.close(); });

async function fresh(): Promise<Db> {
  return asUser(admin, await createUser(admin));
}

// 'today' 2026-12-10 is in cycle 2026-12 (start day 24); the next cycle is 2027-01.
const TODAY = '2026-12-10';

describe('pots summary', () => {
  it('derives saved, remaining, cycles left and per-cycle from opening + contributions', async () => {
    const db = await fresh();
    const id = await createPot(db, { name: 'Boiler', targetPence: 26000, dueOn: '2027-03-12', openingPence: 2000 });
    await addContribution(db, id, '2026-10', 3000);
    await addContribution(db, id, '2026-11', 3000);
    const { pots, intoPotsPerCyclePence } = await getPotsSummary(db, TODAY);
    const p = pots[0];
    expect(p.savedPence).toBe(8000);
    expect(p.remainingPence).toBe(18000);
    expect(p.cyclesLeft).toBe(3);
    expect(p.perCyclePence).toBe(6000);
    expect(p.dueNow).toBe(false);
    // last contribution was 3000: 8000 + 3 x 3000 = 17000, short of 26000
    expect(p.projectedPence).toBe(17000);
    expect(p.covered).toBe(false);
    expect(intoPotsPerCyclePence).toBe(6000);
  });

  it('a due date in the current cycle is due now with the whole remaining amount', async () => {
    const db = await fresh();
    await createPot(db, { name: 'Gift', targetPence: 5000, dueOn: '2026-12-20', openingPence: 1250 });
    const p = (await getPotsSummary(db, TODAY)).pots[0];
    expect(p.cyclesLeft).toBe(0);
    expect(p.dueNow).toBe(true);
    expect(p.perCyclePence).toBe(3750);
    expect(p.coveredNote).toContain('Due now');
  });

  it('cycles left across a year end uses the start-day setting', async () => {
    const db = await fresh();
    await createPot(db, { name: 'Holiday', targetPence: 10000, dueOn: '2027-02-10' });
    const p = (await getPotsSummary(db, '2026-11-30')).pots[0]; // 30 Nov is in cycle 2026-12; due 10 Feb is cycle 2027-02
    expect(p.dueCycleId).toBe('2027-02');
    expect(p.cyclesLeft).toBe(2);
    expect(p.perCyclePence).toBe(5000);
  });

  it('archived pots are left out', async () => {
    const db = await fresh();
    const id = await createPot(db, { name: 'Old', targetPence: 100, dueOn: '2027-06-01' });
    await archivePot(db, id);
    expect((await getPotsSummary(db, TODAY)).pots).toEqual([]);
  });
});

describe('one-off warnings', () => {
  it('a pot that will hold the full amount is covered, with no shortfall', async () => {
    const db = await fresh();
    const id = await createPot(db, { name: 'Boiler', targetPence: 26000, dueOn: '2027-01-14', openingPence: 20000 });
    await addContribution(db, id, '2026-11', 6000);
    const [w] = await getOneOffWarnings(db, TODAY);
    expect(w.potId).toBe(id);
    expect(w.covered).toBe(true);
    expect(w.shortfallPence).toBe(0);
    expect(w.cycleId).toBe('2027-01');
  });

  it('a pot-less one-off is uncovered; shortfall is the full amount; budget figures are unknown without a budget', async () => {
    const db = await fresh();
    const id = await createItem(db, { name: 'Car service', amountPence: 45000, dueOn: '2027-01-14' });
    const [w] = await getOneOffWarnings(db, TODAY);
    expect(w).toMatchObject({ potId: null, oneOffId: id, covered: false, shortfallPence: 45000, savedPence: 0, planned: false });
    expect(w.flexibleBeforePence).toBeNull();
    expect(w.flexibleAfterPence).toBeNull();
  });

  it('an underfunded pot reports the shortfall against what it will hold', async () => {
    const db = await fresh();
    const id = await createPot(db, { name: 'Holiday', targetPence: 30000, dueOn: '2027-01-14', openingPence: 10000 });
    await addContribution(db, id, '2026-11', 5000); // saved 15000, one cycle left to contribute: projects 20000
    const [w] = await getOneOffWarnings(db, TODAY);
    expect(w.covered).toBe(false);
    expect(w.savedPence).toBe(15000);
    expect(w.shortfallPence).toBe(10000);
  });

  it('the lead-time setting changes which warnings appear', async () => {
    const db = await fresh();
    await createItem(db, { name: 'Next cycle', amountPence: 100, dueOn: '2027-01-14' });
    await createItem(db, { name: 'Two ahead', amountPence: 200, dueOn: '2027-02-14' });
    await createItem(db, { name: 'This cycle', amountPence: 300, dueOn: '2026-12-20' });
    await createItem(db, { name: 'Already passed', amountPence: 400, dueOn: '2026-12-05' });
    const names = async () => (await getOneOffWarnings(db, TODAY)).map((w) => w.name);
    expect(await names()).toEqual(['This cycle', 'Next cycle']); // default lead 1
    await db.query(`insert into app_settings (key, value) values ('oneoff_warning_lead_cycles', '2'::jsonb) on conflict (owner_id, key) do update set value = excluded.value`);
    expect(await names()).toEqual(['This cycle', 'Next cycle', 'Two ahead']);
    await db.query(`update app_settings set value = '0'::jsonb where key = 'oneoff_warning_lead_cycles'`);
    expect(await names()).toEqual(['This cycle']);
  });
});

describe('plan the cycle around it', () => {
  it('records the plan for that cycle only and is idempotent', async () => {
    const db = await fresh();
    const id = await createItem(db, { name: 'Car service', amountPence: 45000, dueOn: '2027-01-14' });
    expect((await getOneOffWarnings(db, TODAY))[0].planned).toBe(false);
    await planCycleAroundWarning(db, id, '2027-01');
    await planCycleAroundWarning(db, id, '2027-01');
    const rows = await db.query<{ cycle_id: string; shortfall_pence: number }>('select cycle_id, shortfall_pence from oneoff_plans');
    expect(rows).toEqual([{ cycle_id: '2027-01', shortfall_pence: 45000 }]);
    expect((await getOneOffWarnings(db, TODAY))[0].planned).toBe(true);
    // widening the lead brings a later cycle's one-off into view: it is NOT planned by the January plan
    await createItem(db, { name: 'Later', amountPence: 100, dueOn: '2027-02-14' });
    await db.query(`insert into app_settings (key, value) values ('oneoff_warning_lead_cycles', '2'::jsonb) on conflict (owner_id, key) do update set value = excluded.value`);
    const ws = await getOneOffWarnings(db, TODAY);
    expect(ws.map((w) => [w.name, w.planned])).toEqual([['Car service', true], ['Later', false]]);
  });

  it('works for a pot, and rejects an unknown one-off', async () => {
    const db = await fresh();
    const id = await createPot(db, { name: 'Boiler', targetPence: 26000, dueOn: '2027-01-14' });
    await planCycleAroundWarning(db, id, '2027-01');
    expect((await getOneOffWarnings(db, TODAY))[0].planned).toBe(true);
    await expect(planCycleAroundWarning(db, '00000000-0000-4000-8000-000000000000', '2027-01')).rejects.toThrow('Unknown one-off');
  });
});

describe('coming up', () => {
  it('lists pots falling due and loan payments in the window, not beyond it', async () => {
    const db = await fresh();
    await createItem(db, { name: 'Car service', amountPence: 45000, dueOn: '2027-01-14' });
    await createItem(db, { name: 'Far off', amountPence: 100, dueOn: '2027-06-01' });
    await createLoan(db, { name: 'Family', lender: null, balancePence: 100000, balanceAsOf: '2026-11-23', paymentPence: 20000, paymentDay: 15, annualRateBp: 0 });
    const one = await getComingUp(db, TODAY, 1); // to 23 Dec
    expect(one.map((i) => [i.label, i.date, i.kind, i.amountPence])).toEqual([['Family', '2026-12-15', 'loan', 20000]]);
    const two = await getComingUp(db, TODAY, 2); // to 23 Jan
    expect(two.map((i) => i.label)).toEqual(['Family', 'Car service', 'Family']);
    expect(two.every((i) => !i.isTransfer)).toBe(true);
  });
});

describe('row-level security', () => {
  it('one user cannot see or plan another user\'s one-offs', async () => {
    const a = await fresh();
    const b = await fresh();
    const itemId = await createItem(a, { name: 'Mine', amountPence: 100, dueOn: '2027-01-14' });
    const potId = await createPot(a, { name: 'Mine pot', targetPence: 100, dueOn: '2027-01-14' });
    await planCycleAroundWarning(a, itemId, '2027-01');
    expect(await b.query('select * from oneoff_items')).toEqual([]);
    expect(await b.query('select * from oneoff_plans')).toEqual([]);
    expect(await getOneOffWarnings(b, TODAY)).toEqual([]);
    await expect(planCycleAroundWarning(b, potId, '2027-01')).rejects.toThrow('Unknown one-off');
    const ownerA = (await admin.one<{ owner_id: string }>('select owner_id from oneoff_items where id = $1', [itemId])).owner_id;
    await expect(b.query(`insert into oneoff_plans (owner_id, item_id, cycle_id, shortfall_pence) values ($1, $2, '2027-01', 1)`, [ownerA, itemId]))
      .rejects.toThrow(/row-level security/);
  });
});
