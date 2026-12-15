/** CONTRACT (Wave 0). Owned by the Subscriptions + Insights lane (F), which replaces the bodies. Other lanes import this. */
import type { Db } from '@/lib/db/types';

/** After an import is posted: did any cancel-requested subscription stop charging? Records events. */
export async function checkCancelledAfterImport(db: Db, statementId: string): Promise<void> {
  void db;
  void statementId; // STUB until lane F: nothing to check
}

/** Re-detect recurring charges across both accounts and flag price rises, duplicates and new ones. */
export async function detectSubscriptions(db: Db): Promise<void> {
  void db; // STUB until lane F
}
