/** CONTRACT. Owned by the Subscriptions + Insights lane (F). Other lanes import this. */
import type { Db } from '@/lib/db/types';
import { checkCancelledAfterImportImpl, detectSubscriptionsImpl } from './repo';

export { cancelPlanFor, listSubscriptions, requestCancel, setSubscriptionIgnored, subscriptionTotals } from './repo';
export type { Subscription, SubscriptionFlag, SubscriptionTotals } from './repo';

/** After an import is posted: did any cancel-requested subscription stop charging? Records events. */
export async function checkCancelledAfterImport(db: Db, statementId: string): Promise<void> {
  await checkCancelledAfterImportImpl(db, statementId);
}

/** Re-detect recurring charges across both accounts and flag price rises, duplicates and new ones. */
export async function detectSubscriptions(db: Db): Promise<void> {
  await detectSubscriptionsImpl(db);
}
