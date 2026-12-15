/**
 * "Hand a statement in chat" (B.18): the file goes through the SAME pipeline as /import (stageUpload) and stops at the
 * reconcile result. The chat never approves and never posts: approval happens on /import (binding rule 3 and 7).
 */
import { stageUpload } from '@/features/import/api';
import type { Db } from '@/lib/db/types';
import { NotImplemented } from '@/lib/types';

export interface ChatStatementResult {
  ok: boolean;
  message: string;
  statementId: string | null;
  status: string | null;
  /** true / false when both figures are known; null = not known yet. */
  reconciles: boolean | null;
  gapPence: number | null;
  /** Where to review and approve. */
  href: string;
}

export const MAX_STATEMENT_BYTES = 15 * 1024 * 1024;

export async function handStatementToAgent(db: Db, input: { fileName: string; bytes: Uint8Array }): Promise<ChatStatementResult> {
  const fail = (message: string): ChatStatementResult => ({ ok: false, message, statementId: null, status: null, reconciles: null, gapPence: null, href: '/import' });
  if (input.bytes.byteLength === 0) return fail('That file is empty.');
  if (input.bytes.byteLength > MAX_STATEMENT_BYTES) return fail('That file is too large (15 MB limit).');
  let statementId: string;
  try {
    ({ statementId } = await stageUpload(db, { fileName: input.fileName, bytes: input.bytes }));
  } catch (e) {
    if (e instanceof NotImplemented) return fail('Importing is not available yet.');
    return fail(e instanceof Error ? e.message : 'The statement could not be read.');
  }
  const s = await db.maybeOne<{ status: string; closing: number | null; computed: number | null; reason: string | null }>(
    'select status, closing_balance_pence as closing, computed_closing_pence as computed, failure_reason as reason from statements where id = $1',
    [statementId],
  );
  const closing = s?.closing === null || s?.closing === undefined ? null : Number(s.closing);
  const computed = s?.computed === null || s?.computed === undefined ? null : Number(s.computed);
  const known = closing !== null && computed !== null;
  const reconciles = known ? closing === computed : null;
  const gapPence = known ? closing - computed : null;
  const message = reconciles === true
    ? 'The statement reconciles to its printed closing balance. Nothing is posted yet: review and approve it on the Import screen.'
    : reconciles === false
      ? `The statement does NOT reconcile (the gap is ${gapPence} pence), so it cannot be posted. See the Import screen.`
      : s?.status === 'failed' ? `The statement could not be read${s.reason ? `: ${s.reason}` : ''}.` : 'The statement was received. Its reconcile result is not ready: open the Import screen.';
  return { ok: true, message, statementId, status: s?.status ?? null, reconciles, gapPence, href: '/import' };
}
