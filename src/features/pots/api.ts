/**
 * CONTRACT (Wave 0). Owned by the One-offs + Loans lane (E), which replaces the bodies. Other lanes import this.
 */
import { getCycleBudgetSummary } from '@/features/budget/api';
import { addCycles, cycleById, cycleOf, parseCycleId, todayIso } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getSetting } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { formatGBP, percentOf, type Pence } from '@/lib/money';
import { NotImplemented } from '@/lib/types';
import { cyclesLeft, dueCycleOf, perCyclePence, projectedSaved } from './calc';
import { listContributions, listItems, listPlanKeys, listPots } from './repo';
import { listActiveLoanSchedules } from '@/features/loans/api';
import type { CycleId, IsoDate } from '@/lib/types';

export type PotView = {
  id: string;
  name: string;
  targetPence: Pence;
  dueOn: IsoDate;
  savedPence: Pence;
  remainingPence: Pence;
  /** Cycles left to save in (before the cycle containing the due date). */
  cyclesLeft: number;
  /** remainingPence / cyclesLeft, as whole pence (see lane E for the rounding rule). */
  perCyclePence: Pence;
  /** Display only, 0-100. */
  percentSaved: number;
  coveredNote: string | null;
  /** Cycle containing the due date. */
  dueCycleId: CycleId;
  /** True when no cycle is left to save in (due this cycle or earlier) and money is still needed. */
  dueNow: boolean;
  /** What the pot should hold on the due date if contributions continue at the last recorded amount. */
  projectedPence: Pence;
  /** projectedPence >= targetPence. */
  covered: boolean;
};

export type OneOffWarning = {
  /** The pot that covers it, if any. */
  potId: string | null;
  name: string;
  amountPence: Pence;
  dueOn: IsoDate;
  cycleId: CycleId;
  /** True when the pot will hold the full amount by the due date. */
  covered: boolean;
  /** What the pot holds now (0 when there is no pot). */
  savedPence: Pence;
  /** 0 when covered; null = unknown (never produced by lane E today, but consumers must handle it). */
  shortfallPence: Pence | null;
  /** That cycle's flexible budget before and after the shortfall; null when unknown. */
  flexibleBeforePence: Pence | null;
  flexibleAfterPence: Pence | null;
  /** True once the user has chosen "plan the cycle around it". */
  planned: boolean;
  /** Id to pass to planCycleAroundWarning: the pot id, or the id of a one-off that has no pot (potId is null). */
  oneOffId: string;
};

export type ComingUpItem = {
  label: string;
  date: IsoDate;
  /** null = amount unknown. */
  amountPence: Pence | null;
  kind: 'bill' | 'transfer' | 'loan' | 'one_off' | 'subscription';
  /** Transfers (e.g. the Amex payment) are shown but are not spend. */
  isTransfer: boolean;
};

async function loadPots(db: Db, asOf: IsoDate) {
  const startDay = await getCycleStartDay(db);
  const current = cycleOf(asOf, startDay).id;
  const [pots, contribs] = await Promise.all([listPots(db), listContributions(db)]);
  const views: PotView[] = pots.map((p) => {
    const mine = contribs.filter((c) => c.potId === p.id);
    const savedPence = p.openingPence + mine.reduce((a, c) => a + c.amountPence, 0);
    const remainingPence = Math.max(0, p.targetPence - savedPence);
    const dueCycleId = dueCycleOf(p.dueOn, startDay);
    const left = cyclesLeft(current, dueCycleId);
    const projectedPence = projectedSaved(savedPence, mine, current, dueCycleId);
    const covered = projectedPence >= p.targetPence;
    const dueNow = left === 0 && remainingPence > 0;
    let coveredNote: string | null;
    if (remainingPence === 0) coveredNote = 'Fully saved';
    else if (dueNow) coveredNote = `Due now: ${formatGBP(remainingPence)} still needed`;
    else if (covered) coveredNote = `On track: reaches ${formatGBP(p.targetPence)} by ${cycleById(dueCycleId, startDay).name}`;
    else if (mine.length === 0) coveredNote = 'No contributions recorded yet';
    else coveredNote = `Short by ${formatGBP(p.targetPence - projectedPence)} at the current contribution`;
    return {
      id: p.id, name: p.name, targetPence: p.targetPence, dueOn: p.dueOn, savedPence, remainingPence,
      cyclesLeft: left, perCyclePence: perCyclePence(remainingPence, left),
      percentSaved: Math.min(100, Math.round(percentOf(savedPence, p.targetPence))),
      coveredNote, dueCycleId, dueNow, projectedPence, covered,
    };
  });
  return { startDay, current, views };
}

export async function getPotsSummary(db: Db, asOf: IsoDate): Promise<{ intoPotsPerCyclePence: Pence; pots: PotView[] }> {
  const { views } = await loadPots(db, asOf);
  return { intoPotsPerCyclePence: views.reduce((a, p) => a + p.perCyclePence, 0), pots: views };
}

interface Candidate { savedPence: Pence; oneOffId: string; potId: string | null; name: string; amountPence: Pence; dueOn: IsoDate; covered: boolean; shortfallPence: Pence }

async function candidates(db: Db, asOf: IsoDate): Promise<{ startDay: number; current: CycleId; list: Candidate[] }> {
  const { startDay, current, views } = await loadPots(db, asOf);
  const items = await listItems(db);
  const list: Candidate[] = [
    ...views.map((p) => ({
      savedPence: p.savedPence, oneOffId: p.id, potId: p.id, name: p.name, amountPence: p.targetPence, dueOn: p.dueOn, covered: p.covered,
      shortfallPence: Math.max(0, p.targetPence - p.projectedPence),
    })),
    // A one-off with no pot behind it is never covered: the whole amount comes from the cycle's flexible budget.
    ...items.map((i) => ({ savedPence: 0, oneOffId: i.id, potId: null, name: i.name, amountPence: i.amountPence, dueOn: i.dueOn, covered: i.amountPence === 0, shortfallPence: i.amountPence })),
  ];
  return { startDay, current, list };
}

async function flexibleBudget(db: Db, cycleId: CycleId): Promise<Pence | null> {
  try {
    const s = await getCycleBudgetSummary(db, cycleId);
    return s ? s.byBucket.flexible.budgetPence : null;
  } catch (e) {
    if (e instanceof NotImplemented) return null;
    throw e;
  }
}

/**
 * One-offs due within the lead time (setting `oneoff_warning_lead_cycles`, default 1): due in the current cycle
 * (and not yet past) up to `lead` cycles ahead. Soonest first.
 */
export async function getOneOffWarnings(db: Db, asOf: IsoDate): Promise<OneOffWarning[]> {
  const [{ startDay, current, list }, lead, plans] = await Promise.all([
    candidates(db, asOf), getSetting(db, 'oneoff_warning_lead_cycles'), listPlanKeys(db),
  ]);
  const last = addCycles(current, lead);
  const due = list
    .map((c) => ({ c, cycleId: dueCycleOf(c.dueOn, startDay) }))
    .filter(({ c, cycleId }) => c.dueOn >= asOf && cycleId >= current && cycleId <= last)
    .sort((a, b) => (a.c.dueOn < b.c.dueOn ? -1 : a.c.dueOn > b.c.dueOn ? 1 : a.c.name.localeCompare(b.c.name)));
  const out: OneOffWarning[] = [];
  for (const { c, cycleId } of due) {
    const before = await flexibleBudget(db, cycleId);
    const shortfall = c.covered ? 0 : c.shortfallPence;
    out.push({
      potId: c.potId, oneOffId: c.oneOffId, name: c.name, amountPence: c.amountPence, dueOn: c.dueOn, cycleId,
      covered: c.covered, savedPence: c.savedPence, shortfallPence: shortfall,
      flexibleBeforePence: before, flexibleAfterPence: before === null ? null : before - shortfall,
      planned: plans.has(`${c.oneOffId}|${cycleId}`),
    });
  }
  return out;
}

/** Everything falling due from `asOf` to the end of the cycle `cycles - 1` ahead: pots and loan payments (not subscriptions). */
export async function getComingUp(db: Db, asOf: IsoDate, cycles: number): Promise<ComingUpItem[]> {
  const startDay = await getCycleStartDay(db);
  const end = cycleById(addCycles(cycleOf(asOf, startDay).id, Math.max(1, cycles) - 1), startDay).end;
  const { list } = await candidates(db, asOf);
  const items: ComingUpItem[] = list
    .filter((c) => c.dueOn >= asOf && c.dueOn <= end)
    .map((c) => ({ label: c.name, date: c.dueOn, amountPence: c.amountPence, kind: 'one_off' as const, isTransfer: false }));
  for (const l of await listActiveLoanSchedules(db, asOf, end)) {
    items.push({ label: l.name, date: l.date, amountPence: l.amountPence, kind: 'loan', isTransfer: false });
  }
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
}

/**
 * "Plan the cycle around it" (spec A.7): records that `cycleId`'s flexible budget absorbs this one-off's shortfall,
 * for that cycle only. `oneOffId` is `OneOffWarning.oneOffId` (the pot id, or a pot-less one-off's id).
 * Idempotent: planning the same one-off and cycle again changes nothing.
 */
export async function planCycleAroundWarning(db: Db, oneOffId: string, cycleId: CycleId): Promise<void> {
  parseCycleId(cycleId);
  const { list } = await candidates(db, todayIso());
  const c = list.find((x) => x.oneOffId === oneOffId);
  if (!c) throw new Error('Unknown one-off');
  const shortfall = c.covered ? 0 : c.shortfallPence;
  const col = c.potId ? 'pot_id' : 'item_id';
  await db.query(
    `insert into oneoff_plans (${col}, cycle_id, shortfall_pence) values ($1, $2, $3)
     on conflict (owner_id, ${col}, cycle_id) where ${col} is not null do nothing`,
    [oneOffId, cycleId, shortfall],
  );
}

export type WatchRow = {
  cycleId: CycleId;
  cycleName: string;
  items: { oneOffId: string; name: string; amountPence: Pence; dueOn: IsoDate; covered: boolean; shortfallPence: Pence; hasPot: boolean; reachNote: string | null }[];
};

/** Watch list (spec screen 5): one row per cycle for the next 3 cycles, plus this cycle if anything is still due in it. */
export async function getWatchList(db: Db, asOf: IsoDate): Promise<WatchRow[]> {
  const { startDay, current, list } = await candidates(db, asOf);
  const rows: WatchRow[] = [];
  for (let k = 0; k <= 3; k++) {
    const cycleId = addCycles(current, k);
    const items = list
      .filter((c) => dueCycleOf(c.dueOn, startDay) === cycleId && (k > 0 || c.dueOn >= asOf))
      .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.name.localeCompare(b.name)))
      .map((c) => ({
        oneOffId: c.oneOffId, name: c.name, amountPence: c.amountPence, dueOn: c.dueOn, covered: c.covered,
        shortfallPence: c.covered ? 0 : c.shortfallPence, hasPot: c.potId !== null, reachNote: null,
      }));
    if (k === 0 && items.length === 0) continue;
    rows.push({ cycleId, cycleName: cycleById(cycleId, startDay).name, items });
  }
  return rows;
}
