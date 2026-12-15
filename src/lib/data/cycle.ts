import type { Db } from '@/lib/db/types';
import {
  DEFAULT_CYCLE_START_DAY, addCycles, assertStartDay, cycleById, cycleOf, todayIso, type Cycle,
} from '@/lib/cycles';
import type { IsoDate } from '@/lib/types';

/** Current cycle start day: the cycle_settings row with the latest effective_from, else the default (24). */
export async function getCycleStartDay(db: Db): Promise<number> {
  const row = await db.maybeOne<{ start_day: number }>(
    'select start_day from cycle_settings order by effective_from desc, created_at desc limit 1',
  );
  return row ? row.start_day : DEFAULT_CYCLE_START_DAY;
}

/** Records a new start day effective from `effectiveFrom` (default today). History is kept: rows are never edited. */
export async function setCycleStartDay(db: Db, startDay: number, effectiveFrom: IsoDate = todayIso()): Promise<void> {
  assertStartDay(startDay);
  await db.query('insert into cycle_settings (start_day, effective_from) values ($1, $2::date)', [startDay, effectiveFrom]);
}

/** The cycle containing `today` (default: today, or the fixed demo date in demo mode). */
export async function currentCycle(db: Db, today: IsoDate = todayIso()): Promise<Cycle> {
  return cycleOf(today, await getCycleStartDay(db));
}

/** The most recent cycle that has finished. */
export async function lastClosedCycle(db: Db, today: IsoDate = todayIso()): Promise<Cycle> {
  const startDay = await getCycleStartDay(db);
  return cycleById(addCycles(cycleOf(today, startDay).id, -1), startDay);
}
