import type { Db } from '@/lib/db/types';
import { validatePattern, type MatchType, type RuleField } from './matcher';
import { assertCategoryTarget, createRule, type Rule } from './rules-repo';

export const RULE_PROPOSAL_KIND = 'category_rule';

export interface RuleProposalInput {
  pattern: string;
  matchType?: MatchType;
  field?: RuleField;
  categoryId: string;
  subcategoryId?: string | null;
  rationale?: string;
  /** Transaction ids / merchant strings the suggestion is based on. */
  evidence: Record<string, unknown>;
}

/** The agent proposes; nothing changes until a human approves (binding rule 7). Inserts a pending proposal. */
export async function proposeRule(db: Db, input: RuleProposalInput): Promise<string> {
  const matchType = input.matchType ?? 'word';
  const err = validatePattern(input.pattern, matchType);
  if (err) throw new Error(err);
  await assertCategoryTarget(db, input.categoryId, input.subcategoryId ?? null);
  const row = await db.one<{ id: string }>(
    `insert into agent_proposals (kind, payload, rationale, evidence, status)
     values ($1, $2::jsonb, $3, $4::jsonb, 'pending') returning id`,
    [
      RULE_PROPOSAL_KIND,
      JSON.stringify({ pattern: input.pattern.trim(), matchType, field: input.field ?? 'description', categoryId: input.categoryId, subcategoryId: input.subcategoryId ?? null }),
      input.rationale ?? null,
      JSON.stringify(input.evidence),
    ],
  );
  return row.id;
}

/**
 * Creates the rule (source 'agent') only when the proposal is 'approved', then marks it 'applied'.
 * A pending, rejected or already-applied proposal throws and changes nothing.
 */
export async function applyApprovedRuleProposal(db: Db, proposalId: string): Promise<Rule> {
  return db.tx(async (t) => {
    const p = await t.maybeOne<{ kind: string; status: string; payload: { pattern: string; matchType: MatchType; field: RuleField; categoryId: string; subcategoryId: string | null } }>(
      'select kind, status, payload from agent_proposals where id = $1', [proposalId],
    );
    if (!p) throw new Error('Proposal not found');
    if (p.kind !== RULE_PROPOSAL_KIND) throw new Error('Not a category rule proposal');
    if (p.status !== 'approved') throw new Error(`Proposal is ${p.status}, not approved: nothing was applied`);
    const claimed = await t.query("update agent_proposals set status = 'applied' where id = $1 and status = 'approved' returning id", [proposalId]);
    if (claimed.length !== 1) throw new Error('Proposal is no longer approved: nothing was applied');
    return createRule(t, {
      pattern: p.payload.pattern, matchType: p.payload.matchType, field: p.payload.field,
      categoryId: p.payload.categoryId, subcategoryId: p.payload.subcategoryId, source: 'agent',
    });
  });
}
