/**
 * Hooks run after a statement has been posted. A later lane adds to this list.
 * A failing hook never undoes the posting; it is recorded in import_audit instead.
 */
import type { Db } from '@/lib/db/types';
import { checkCancelledAfterImport, detectSubscriptions } from '@/features/subscriptions/api';

export type PostHook = (db: Db, statementId: string) => Promise<void>;

export const postHooks: PostHook[] = [
  (db, statementId) => checkCancelledAfterImport(db, statementId),
  (db) => detectSubscriptions(db),
];
