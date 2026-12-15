import type { Db } from '@/lib/db/types';
import type { IsoDate } from '@/lib/types';

/** Period end of the most recent POSTED statement, or null when nothing has been imported yet. */
export async function latestPostedPeriodEnd(db: Db): Promise<IsoDate | null> {
  const row = await db.maybeOne<{ d: IsoDate | null }>(
    "select max(period_end) as d from statements where status = 'posted'",
  );
  return row?.d ?? null;
}
