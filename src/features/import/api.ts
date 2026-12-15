/**
 * CONTRACT (Wave 0), implemented by the Import lane (A). Other lanes import this.
 * Keep this module chain loadable outside Next (the migration CLI imports it with plain tsx): no `server-only`,
 * no Next runtime imports here or in pipeline.ts. Guards belong in route handlers, server actions and screens.
 */
import type { Db } from '@/lib/db/types';
import { approveStatement as approve, stageUpload as stage } from './pipeline';

/** Stores the original file privately and creates a statement row (status 'uploaded'). Nothing posts here. */
export async function stageUpload(
  db: Db,
  input: { fileName: string; bytes: Uint8Array; accountId?: string },
): Promise<{ statementId: string }> {
  return stage(db, input);
}

/**
 * User approval of a RECONCILED statement: posts its transactions to the ledger.
 * Refuses unless the statement reconciles to its printed closing balance to the penny (binding rule 3).
 * If it overlaps a statement already imported for the same account, pass `acknowledgeOverlap` after warning the user.
 */
export async function approveStatement(db: Db, statementId: string, opts?: { acknowledgeOverlap?: boolean }): Promise<void> {
  return approve(db, statementId, opts);
}
