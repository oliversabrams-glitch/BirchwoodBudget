import { computeRecapFacts, templateRecap } from '@/features/agent/recap';
import { lastClosedCycle } from '@/lib/data/cycle';
import type { Db } from '@/lib/db/types';

/**
 * Demo seed extension for the agent lane (sample data, clearly labelled): a month-end recap for the last closed cycle,
 * computed from the seeded ledger like a real one, and one PENDING rule proposal. Nothing here is applied.
 */
export async function seed(db: Db, userId: string): Promise<void> {
  const closed = await lastClosedCycle(db);
  const facts = await computeRecapFacts(db, closed.id);
  await db.query(
    `insert into agent_recaps (owner_id, cycle_id, statement_id, facts, prose, source, evidence, sample)
     values ($1, $2, null, $3::jsonb, $4, 'template', '{}'::jsonb, true)`,
    [userId, closed.id, JSON.stringify(facts), `Sample recap. ${templateRecap(facts)}`],
  );

  const merchant = 'Slice Society';
  const cat = await db.maybeOne<{ id: string; sub: string | null }>(
    `select c.id, (select s.id from categories s where s.parent_id = c.id and s.name = 'Takeaway') as sub
       from categories c where c.name = 'Eating out' and c.parent_id is null`,
  );
  if (!cat) return;
  const ids = (await db.query<{ id: string }>('select id from transactions where merchant = $1 order by posted_on desc limit 6', [merchant])).map((r) => r.id);
  await db.query(
    `insert into agent_proposals (owner_id, kind, payload, rationale, evidence, status)
     values ($1, 'category_rule', $2::jsonb, $3, $4::jsonb, 'pending')`,
    [
      userId,
      JSON.stringify({ pattern: merchant, matchType: 'exact', field: 'merchant', categoryId: cat.id, subcategoryId: cat.sub }),
      `Sample proposal: you moved "${merchant}" to Takeaway more than once.`,
      JSON.stringify({ transactionIds: ids, sample: true }),
    ],
  );
}
