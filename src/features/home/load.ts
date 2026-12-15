import { getCycleBudgetSummary, getSafeToSpend } from '@/features/budget/api';
import { getTopPointers } from '@/features/insights/api';
import { getLoansSummary } from '@/features/loans/api';
import { getComingUp, getOneOffWarnings, getPotsSummary, type ComingUpItem } from '@/features/pots/api';
import { getBucketTotalsByCycle } from '@/features/spending/api';
import { lastClosedCycle } from '@/lib/data/cycle';
import type { Db } from '@/lib/db/types';
import { addCycles, lastNCycles, todayIso, type Cycle } from '@/lib/cycles';
import type { IsoDate } from '@/lib/types';
import {
  buildBucketBars, buildHero, buildTrend, buildWarning, intoPots, loansLeft, safeToSpend, topPointers,
} from './model';

/** Loads every Home block through the cross-lane contracts only. */
export async function loadHome(db: Db, today: IsoDate = todayIso()) {
  const cycle: Cycle = await lastClosedCycle(db, today);
  const nextId = addCycles(cycle.id, 1);
  const trendIds = lastNCycles(cycle.id, 12);
  const [summary, safe, pots, warnings, comingUp, loans, bucketRows, pointers] = await Promise.all([
    getCycleBudgetSummary(db, cycle.id),
    getSafeToSpend(db, nextId),
    getPotsSummary(db, today),
    getOneOffWarnings(db, today),
    getComingUp(db, today, 1),
    getLoansSummary(db, today),
    getBucketTotalsByCycle(db, trendIds),
    getTopPointers(db, 3),
  ]);
  const upcoming: ComingUpItem[] = [...comingUp].sort((a, b) => a.date.localeCompare(b.date));
  return {
    cycle,
    nextCycleId: nextId,
    hero: buildHero(summary),
    safeToSpendPence: safeToSpend(safe),
    intoPotsPence: intoPots(pots),
    loansLeftPence: loansLeft(loans),
    bucketBars: buildBucketBars(summary),
    trend: buildTrend(trendIds, bucketRows),
    budgetPence: summary?.budgetPence ?? null,
    warning: buildWarning(warnings),
    pointers: topPointers(pointers, 3),
    upcoming,
  };
}
