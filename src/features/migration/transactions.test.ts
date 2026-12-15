import { describe, expect, it } from 'vitest';
import { applyRuleProposals, planRuleProposals } from './transactions';
import { count, setup } from './testkit';

const HEAD = 'Title\nDate,Month,Description,Money Out,Money In,,Category';
const csv = (...lines: string[]) => [HEAD, ...lines].join('\n');

describe('planRuleProposals', () => {
  it('rejects a file with the wrong header', async () => {
    const { db } = await setup();
    expect((await planRuleProposals(db, 'a,b,c\n1,2,3')).report.rejected).toMatch(/header not found/);
  });

  it('proposes one rule per consistently-categorised description and skips conflicts, blanks and unknown categories', async () => {
    const { db, cats } = await setup();
    const { report, proposals } = await planRuleProposals(
      db,
      csv(
        '01.01.2027,Jan,Corner Shop,10.00,,,Groceries',
        '02.01.2027,Jan,corner  shop,5.00,,,Groceries',
        '03.01.2027,Jan,Power Co,40.00,,,Utilities',
        '04.01.2027,Jan,Power Co,40.00,,,Dining',
        '05.01.2027,Jan,Cafe,3.00,,,Dining',
        '06.01.2027,Jan,Cafe,3.00,,,',
        '07.01.2027,Jan,Mystery,3.00,,,Elsewhere',
        '08.01.2027,Jan,Blank cat,3.00,,,',
      ),
    );
    expect(proposals.map((p) => [p.pattern, p.categoryId, p.occurrences])).toEqual([['Corner Shop', cats.Groceries, 2]]);
    expect(Object.keys(report.skips).sort()).toEqual([
      'category_not_in_new_app', 'description_has_conflicting_or_missing_categories', 'no_category_in_old_sheet',
    ]);
    expect(report.writes['agent_proposals (category_rule, pending)']).toBe(1);
  });

  it('apply creates pending proposals only: the ledger is untouched and nothing is auto-approved', async () => {
    const { db } = await setup();
    const text = csv('01.01.2027,Jan,Corner Shop,10.00,,,Groceries');
    const plan = await planRuleProposals(db, text);
    expect(await count(db, 'agent_proposals')).toBe(0); // dry run wrote nothing
    await applyRuleProposals(db, plan.proposals);
    const p = await db.one<{ kind: string; status: string; payload: { pattern: string; matchType: string } }>('select kind, status, payload from agent_proposals');
    expect(p.kind).toBe('category_rule');
    expect(p.status).toBe('pending');
    expect(p.payload).toMatchObject({ pattern: 'Corner Shop', matchType: 'exact' });
    expect(await count(db, 'transactions')).toBe(0);
    expect(await count(db, 'statements')).toBe(0);
    expect(await count(db, 'category_rules')).toBe(0);
    const again = await planRuleProposals(db, text);
    expect(again.proposals).toEqual([]);
    expect(again.report.skips.proposal_or_rule_already_present).toHaveLength(1);
  });
});
