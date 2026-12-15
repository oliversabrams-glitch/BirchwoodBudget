import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { proposeRule } from '@/features/categorise/api';
import { recordCorrectionWithRule } from '@/features/categorise/learning';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';
import { makeAccount, makeCategory, makeStatement, makeTransaction } from '@/test/factories';
import { loadNeedsYou } from './needs';
import { decideProposal, listPendingProposals, proposeRulesFromCorrections } from './proposals';

const importApi = vi.hoisted(() => ({ stageUpload: vi.fn(), approveStatement: vi.fn() }));
vi.mock('@/features/import/api', () => importApi);

let root: TestDb;
let db: Db;
let cat: string;
let acct: string;
let st: string;

beforeAll(async () => { root = await createTestDb(); });
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  acct = await makeAccount(db);
  st = await makeStatement(db, acct);
  cat = await makeCategory(db, { name: 'Eating out', bucket: 'flexible' });
  importApi.stageUpload.mockReset();
  importApi.approveStatement.mockReset();
});

const rules = () => db.query<{ pattern: string; source: string }>('select pattern, source from category_rules where source = $1', ['agent']);
const status = async (id: string) => (await db.one<{ status: string }>('select status from agent_proposals where id = $1', [id])).status;

describe('rule proposals (binding rule 7)', () => {
  it('a pending proposal changes nothing, and shows in Needs you with approve/reject data', async () => {
    const id = await proposeRule(db, { pattern: 'Noodle Bar', matchType: 'exact', field: 'merchant', categoryId: cat, evidence: { transactionIds: [] } });
    expect(await status(id)).toBe('pending');
    expect(await rules()).toEqual([]);
    const needs = await loadNeedsYou(db, '2026-12-10');
    const n = needs.find((x) => x.kind === 'proposal')!;
    expect(n.proposal!.id).toBe(id);
    expect(n.text).toBe('Rule: always file "Noodle Bar" under Eating out');
    expect(await rules()).toEqual([]); // viewing it does not apply it
  });

  it('reject marks it rejected and creates no rule', async () => {
    const id = await proposeRule(db, { pattern: 'Noodle Bar', matchType: 'exact', field: 'merchant', categoryId: cat, evidence: {} });
    await decideProposal(db, id, 'reject');
    expect(await status(id)).toBe('rejected');
    expect(await rules()).toEqual([]);
    expect(await listPendingProposals(db)).toEqual([]);
    await expect(decideProposal(db, id, 'approve')).rejects.toThrow(/already rejected/);
    expect(await rules()).toEqual([]);
  });

  it('approve applies it through Lane B exactly once (source agent) and marks it applied', async () => {
    const id = await proposeRule(db, { pattern: 'Noodle Bar', matchType: 'exact', field: 'merchant', categoryId: cat, evidence: {} });
    await decideProposal(db, id, 'approve');
    expect(await status(id)).toBe('applied');
    expect(await rules()).toEqual([{ pattern: 'Noodle Bar', source: 'agent' }]);
    await expect(decideProposal(db, id, 'approve')).rejects.toThrow(/already applied/);
    expect(await rules()).toHaveLength(1);
  });

  it('an unknown proposal or an unsupported kind changes nothing', async () => {
    await expect(decideProposal(db, '00000000-0000-0000-0000-000000000000', 'approve')).rejects.toThrow(/not found/);
    const r = await db.one<{ id: string }>("insert into agent_proposals (kind, payload) values ('move_money', '{}'::jsonb) returning id");
    await expect(decideProposal(db, r.id, 'approve')).rejects.toThrow(/Cannot apply/);
    expect(await status(r.id)).toBe('pending');
  });

  it('the agent proposes rules for repeated corrections but never applies them, and does not nag twice', async () => {
    const txs: string[] = [];
    for (let i = 0; i < 3; i++) txs.push(await makeTransaction(db, { statementId: st, accountId: acct, amountPence: -500 - i, merchant: 'Noodle Bar', categoryId: null }));
    for (const t of txs) await recordCorrectionWithRule(db, t, cat, null);
    // The user's own learned rule already covers it: nothing to propose.
    expect(await proposeRulesFromCorrections(db)).toEqual([]);
    await db.query("update category_rules set active = false where pattern = 'Noodle Bar'");
    const created = await proposeRulesFromCorrections(db);
    expect(created).toHaveLength(1);
    expect(await status(created[0])).toBe('pending');
    expect(await rules()).toEqual([]);
    expect(await proposeRulesFromCorrections(db)).toEqual([]);
    const [p] = await listPendingProposals(db);
    expect(p.rationale).toBe('You moved 3 "Noodle Bar" transactions to Eating out.');
    expect(p.evidenceHref).toContain('/query?tx=');
  });
});

describe('hand a statement in chat', () => {
  it('stages through the import pipeline, shows the reconcile result, never approves or posts', async () => {
    const { handStatementToAgent } = await import('./statement');
    importApi.stageUpload.mockImplementation(async (d: Db) => {
      const id = await makeStatement(d, acct, { opening: 1000, closing: 5000, computedClosing: 5000, status: 'reconciled' });
      return { statementId: id };
    });
    const r = await handStatementToAgent(db, { fileName: 'jan.csv', bytes: new Uint8Array([1, 2, 3]) });
    expect(importApi.stageUpload).toHaveBeenCalledTimes(1);
    expect(importApi.stageUpload.mock.calls[0][1]).toMatchObject({ fileName: 'jan.csv' });
    expect(importApi.approveStatement).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: true, reconciles: true, gapPence: 0, href: '/import', status: 'reconciled' });
    expect(r.message).toMatch(/Nothing is posted yet/);
    expect(await db.query("select 1 from transactions where status = 'posted'")).toEqual([]);
    expect((await db.one<{ status: string }>('select status from statements where id = $1', [r.statementId])).status).toBe('reconciled');
  });

  it('reports a statement that does not reconcile, with the gap in pence', async () => {
    const { handStatementToAgent } = await import('./statement');
    importApi.stageUpload.mockImplementation(async (d: Db) => ({ statementId: await makeStatement(d, acct, { opening: 0, closing: 5000, computedClosing: 4900, status: 'parsed' }) }));
    const r = await handStatementToAgent(db, { fileName: 'x.csv', bytes: new Uint8Array([1]) });
    expect(r).toMatchObject({ ok: true, reconciles: false, gapPence: 100 });
    expect(r.message).toMatch(/does NOT reconcile/);
    expect(importApi.approveStatement).not.toHaveBeenCalled();
  });

  it('copes with the import lane being unavailable, an empty file and an oversized file', async () => {
    const { handStatementToAgent, MAX_STATEMENT_BYTES } = await import('./statement');
    const { NotImplemented } = await import('@/lib/types');
    importApi.stageUpload.mockRejectedValue(new NotImplemented('import.stageUpload'));
    expect(await handStatementToAgent(db, { fileName: 'a', bytes: new Uint8Array([1]) })).toMatchObject({ ok: false, message: 'Importing is not available yet.' });
    expect((await handStatementToAgent(db, { fileName: 'a', bytes: new Uint8Array() })).ok).toBe(false);
    expect((await handStatementToAgent(db, { fileName: 'a', bytes: new Uint8Array(MAX_STATEMENT_BYTES + 1) })).ok).toBe(false);
    expect(importApi.approveStatement).not.toHaveBeenCalled();
  });
});
