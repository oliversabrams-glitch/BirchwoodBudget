import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getLoansSummary } from '@/features/loans/api';
import { DEMO_TODAY } from '@/lib/cycles';
import { DEMO_USER_ID } from '@/lib/demo/constants';
import { ensureDemoUser, seedDemo } from '@/lib/demo/seed';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, type TestDb } from '@/test/db';
import { getComingUp, getOneOffWarnings, getPotsSummary, getWatchList } from './api';

let root: TestDb;
let db: Db;
beforeAll(async () => {
  root = await createTestDb();
  await ensureDemoUser(root, DEMO_USER_ID);
  db = asUser(root, DEMO_USER_ID);
  await seedDemo(db, DEMO_USER_ID);
});
afterAll(async () => { await root.pg.close(); });

describe('demo data (sample figures from the mock-up)', () => {
  it('pot per-cycle amounts match the mock-up and total 550', async () => {
    const s = await getPotsSummary(db, DEMO_TODAY);
    const per = Object.fromEntries(s.pots.map((p) => [p.name, p.perCyclePence]));
    expect(per).toEqual({ 'Car insurance renewal': 9000, 'Summer holiday': 30000, 'Boiler service': 6000, 'Christmas 2027': 10000 });
    expect(s.intoPotsPerCyclePence).toBe(55000);
  });

  it('the car service is the one uncovered warning and the boiler is covered in the watch list', async () => {
    const w = await getOneOffWarnings(db, DEMO_TODAY);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ name: 'Car service and MOT', amountPence: 45000, cycleId: '2027-01', covered: false, shortfallPence: 45000, planned: false });
    const watch = await getWatchList(db, DEMO_TODAY);
    expect(watch.map((r) => [r.cycleId, r.items.map((i) => i.name)])).toEqual([['2027-01', ['Car service and MOT']], ['2027-02', []], ['2027-03', ['Boiler service']]]);
    expect(watch[2].items[0].covered).toBe(true);
  });

  it('loans: unknown rate stays unknown; interest-free payoffs match the mock-up', async () => {
    const s = await getLoansSummary(db, DEMO_TODAY);
    expect(s.totalBalancePence).toBe(735000);
    const by = Object.fromEntries(s.loans.map((l) => [l.name, l]));
    expect(by['Car repair loan']).toMatchObject({ paymentsLeft: null, payoffDate: null, payoffNote: 'Unknown: rate not set' });
    expect(by['Sofa finance (0%)']).toMatchObject({ paymentsLeft: 15, payoffDate: '2028-02-15' });
    expect(by['Family loan']).toMatchObject({ paymentsLeft: 18, payoffDate: '2028-05-15' });
  });

  it('coming up this cycle includes the three loan payments on the 15th', async () => {
    const c = await getComingUp(db, DEMO_TODAY, 1);
    expect(c.filter((i) => i.kind === 'loan').map((i) => [i.label, i.date, i.amountPence])).toEqual([
      ['Car repair loan', '2026-12-15', 15000], ['Family loan', '2026-12-15', 20000], ['Sofa finance (0%)', '2026-12-15', 13000],
    ]);
  });
});
