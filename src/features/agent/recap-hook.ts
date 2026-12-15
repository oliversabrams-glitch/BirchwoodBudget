/**
 * Registers the month-end close recap as an import post-hook. Called from the Next-side approve action, not from the
 * import module itself: `@/features/import/api` must load outside Next (the migration CLI), and the agent pulls in the
 * server-only API client. The hook runs after the posting transaction; a failure is audited and never undoes it.
 */
import { postHooks, type PostHook } from '@/features/import/post-hooks';
import { writeCloseRecap } from './recap';

export const closeRecapHook: PostHook = (db, statementId) => writeCloseRecap(db, statementId);

/** Idempotent. Runs last, after the subscription hooks, so the recap sees this statement's flags. */
export function registerCloseRecapHook(): void {
  if (!postHooks.includes(closeRecapHook)) postHooks.push(closeRecapHook);
}
