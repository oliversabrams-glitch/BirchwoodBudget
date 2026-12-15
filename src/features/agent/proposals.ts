/**
 * Proposals: the agent may CREATE them; only an explicit human decision changes anything (binding rule 7).
 * Pending and rejected proposals change nothing. Approving a `category_rule` proposal applies it through Lane B.
 */
import { applyApprovedRuleProposal, proposeRule } from '@/features/categorise/api';
import { RULE_PROPOSAL_KIND } from '@/features/categorise/proposals';
import { queryHref } from '@/features/query/href';
import type { Db } from '@/lib/db/types';

export interface ProposalView {
  id: string;
  kind: string;
  /** Plain-English line, e.g. Always file "Tesco" under Groceries. */
  summary: string;
  rationale: string | null;
  evidenceHref: string | null;
  createdAt: string;
}

interface Row {
  id: string; kind: string; payload: Record<string, unknown>; rationale: string | null; evidence: { transactionIds?: string[] } | null;
  created_at: string; category_name: string | null; subcategory_name: string | null;
}

export async function listPendingProposals(db: Db): Promise<ProposalView[]> {
  const rows = await db.query<Row>(
    `select p.id, p.kind, p.payload, p.rationale, p.evidence, p.created_at, c.name as category_name, sc.name as subcategory_name
       from agent_proposals p
       left join categories c on c.id::text = p.payload->>'categoryId'
       left join categories sc on sc.id::text = p.payload->>'subcategoryId'
      where p.status = 'pending' order by p.created_at, p.id`,
  );
  return rows.map((r) => {
    const ids = r.evidence?.transactionIds ?? [];
    const target = r.subcategory_name ? `${r.category_name} / ${r.subcategory_name}` : (r.category_name ?? 'a category');
    const summary = r.kind === RULE_PROPOSAL_KIND
      ? `Rule: always file "${String(r.payload.pattern)}" under ${target}`
      : `Proposal: ${r.kind}`;
    return {
      id: r.id, kind: r.kind, summary, rationale: r.rationale, createdAt: r.created_at,
      evidenceHref: ids.length ? queryHref({ tx: ids }) : null,
    };
  });
}

export type Decision = 'approve' | 'reject';

/**
 * The human's decision. Reject marks it rejected and nothing else. Approve marks it approved and applies it, in one
 * transaction (so a failure leaves it pending). Only a pending proposal can be decided; anything else throws and
 * changes nothing.
 */
export async function decideProposal(db: Db, proposalId: string, decision: Decision): Promise<void> {
  await db.tx(async (t) => {
    const p = await t.maybeOne<{ kind: string; status: string }>('select kind, status from agent_proposals where id = $1', [proposalId]);
    if (!p) throw new Error('Proposal not found');
    if (p.status !== 'pending') throw new Error(`Proposal is already ${p.status}`);
    if (decision === 'reject') {
      await t.query("update agent_proposals set status = 'rejected', decided_at = now() where id = $1 and status = 'pending'", [proposalId]);
      return;
    }
    if (p.kind !== RULE_PROPOSAL_KIND) throw new Error(`Cannot apply a "${p.kind}" proposal yet`);
    await t.query("update agent_proposals set status = 'approved', decided_at = now() where id = $1 and status = 'pending'", [proposalId]);
    await applyApprovedRuleProposal(t, proposalId);
  });
}

/**
 * Creates (never applies) rule proposals for merchants the user has corrected to the same category at least
 * `minCorrections` times where no active rule already says so, and that were never proposed before (any status).
 */
export async function proposeRulesFromCorrections(db: Db, minCorrections = 3): Promise<string[]> {
  const rows = await db.query<{
    merchant: string; category_id: string; subcategory_id: string | null; n: number; ids: string[]; category_name: string;
  }>(
    `select t.merchant, h.to_category_id as category_id, h.to_subcategory_id as subcategory_id,
            count(distinct h.transaction_id)::int as n, array_agg(distinct t.id::text) as ids, c.name as category_name
       from category_history h
       join transactions t on t.id = h.transaction_id
       join categories c on c.id = h.to_category_id
      where h.changed_by = 'user' and t.merchant is not null and h.to_category_id is not null
        and t.category_id = h.to_category_id and t.subcategory_id is not distinct from h.to_subcategory_id
      group by t.merchant, h.to_category_id, h.to_subcategory_id, c.name
     having count(distinct h.transaction_id) >= $1
      order by t.merchant`,
    [minCorrections],
  );
  const created: string[] = [];
  for (const r of rows) {
    const rule = await db.maybeOne(
      `select 1 as x from category_rules where active and field = 'merchant' and match_type = 'exact' and upper(pattern) = upper($1)
          and category_id = $2 and subcategory_id is not distinct from $3::uuid limit 1`,
      [r.merchant, r.category_id, r.subcategory_id],
    );
    if (rule) continue;
    const earlier = await db.maybeOne(
      `select 1 as x from agent_proposals where kind = $1 and payload->>'pattern' = $2 and payload->>'categoryId' = $3 limit 1`,
      [RULE_PROPOSAL_KIND, r.merchant, r.category_id],
    );
    if (earlier) continue;
    created.push(await proposeRule(db, {
      pattern: r.merchant, matchType: 'exact', field: 'merchant', categoryId: r.category_id, subcategoryId: r.subcategory_id,
      rationale: `You moved ${r.n} "${r.merchant}" transactions to ${r.category_name}.`, evidence: { transactionIds: r.ids },
    }));
  }
  return created;
}
