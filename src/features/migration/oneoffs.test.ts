import { describe, expect, it } from 'vitest';
import { applyOneOffs, planOneOffs } from './oneoffs';
import { count, setup } from './testkit';

const HEAD = ['Title row', 'Description,Due,Amount,Paid,Category,,,,,Notes,,', ''];
const csv = (...lines: string[]) => [...HEAD, ...lines].join('\n');

describe('planOneOffs', () => {
  it('rejects when a required header is missing', async () => {
    const { db } = await setup();
    const r = await planOneOffs(db, 'Name,When,Cost\nx,y,z');
    expect(r.report.rejected).toMatch(/header not found/);
    expect(r.writes).toEqual([]);
  });

  it('rejects an unknown column unless explicitly ignored', async () => {
    const { db } = await setup();
    const text = 'Description,Due,Amount,Paid,Category,,,,,Notes,Surprise\nA,01.02.2027,10.00,No,Groceries,,,,,,';
    expect((await planOneOffs(db, text)).report.rejected).toMatch(/unknown column/);
    const ok = await planOneOffs(db, text, { ignoreExtraColumns: true });
    expect(ok.writes).toHaveLength(1);
  });

  it('maps unpaid, fully-dated, priced items to pots and flags everything it cannot know', async () => {
    const { db, cats } = await setup();
    const { report, writes } = await planOneOffs(
      db,
      csv(
        'Boiler service,15.03.2027,185.50,No,Utilities,,,,,note',
        'Paid thing,01.01.2027,50,Yes,Utilities',
        'Month only,Sep 2027,100,No,Utilities',
        'TBC date,TBC,100,No,Utilities',
        'No price,01.06.2027,,No,Utilities',
        'Odd price,01.06.2027,12.345,No,Utilities',
        'Uncategorised,01.07.2027,20,No,NoSuchCategory',
      ),
    );
    expect(report.rejected).toBeNull();
    expect(writes.map((w) => [w.name, w.targetPence, w.dueOn, w.categoryId])).toEqual([
      ['Boiler service', 18550, '2027-03-15', cats.Utilities],
      ['Uncategorised', 2000, '2027-07-01', null],
    ]);
    expect(Object.keys(report.skips).sort()).toEqual(['already_paid', 'amount_unknown', 'due_date_not_a_full_date', 'unreadable_amount']);
    expect(report.skips.due_date_not_a_full_date).toHaveLength(2);
    expect(report.notes.join(' ')).toMatch(/1 item\(s\) have a category name that matches no category/);
  });

  it('dry run writes nothing; apply inserts; re-run does not duplicate', async () => {
    const { db } = await setup();
    const text = csv('Boiler service,15.03.2027,185.50,No,Utilities');
    const plan = await planOneOffs(db, text);
    expect(await count(db, 'pots')).toBe(0);
    await applyOneOffs(db, plan.writes);
    const pot = await db.one<{ target_pence: number; due_on: string; saved_pence_opening: number }>('select target_pence, due_on, saved_pence_opening from pots');
    expect(pot).toEqual({ target_pence: 18550, due_on: '2027-03-15', saved_pence_opening: 0 });
    const again = await planOneOffs(db, text);
    expect(again.writes).toEqual([]);
    expect(again.report.skips.pot_already_present).toHaveLength(1);
  });
});
