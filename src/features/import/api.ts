/** CONTRACT (Wave 0). Owned by the Import lane (A), which replaces the bodies. Other lanes import this. */
import type { Db } from '@/lib/db/types';
import { NotImplemented } from '@/lib/types';

/** Stores the original file privately and creates a statement row (status 'uploaded'). Nothing posts here. */
export async function stageUpload(
  db: Db,
  input: { fileName: string; bytes: Uint8Array; accountId?: string },
): Promise<{ statementId: string }> {
  void db;
  void input;
  throw new NotImplemented('import.stageUpload');
}

/**
 * User approval of a RECONCILED statement: posts its transactions to the ledger.
 * Must refuse unless the statement reconciles to its printed closing balance to the penny (binding rule 3).
 */
export async function approveStatement(db: Db, statementId: string): Promise<void> {
  void db;
  void statementId;
  throw new NotImplemented('import.approveStatement');
}
