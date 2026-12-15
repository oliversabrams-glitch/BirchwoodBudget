/**
 * Pure recurring-charge detection. No database, no floats: money is integer pence, dates are ISO strings.
 */
import type { Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

export type Cadence = 'monthly' | 'annual' | 'weekly' | 'quarterly';

export interface Charge {
  id: string;
  postedOn: IsoDate;
  /** Positive pence paid. */
  amountPence: Pence;
}

export interface CadenceRule {
  cadence: Cadence;
  minCharges: number;
  minGap: number;
  maxGap: number;
  /** Charges per year (for the annual cost). */
  perYear: number;
}

export const CADENCE_RULES: Record<Cadence, CadenceRule> = {
  weekly: { cadence: 'weekly', minCharges: 4, minGap: 6, maxGap: 8, perYear: 52 },
  monthly: { cadence: 'monthly', minCharges: 3, minGap: 26, maxGap: 35, perYear: 12 },
  quarterly: { cadence: 'quarterly', minCharges: 3, minGap: 85, maxGap: 95, perYear: 4 },
  annual: { cadence: 'annual', minCharges: 2, minGap: 350, maxGap: 380, perYear: 1 },
};

/** Charges closer together than this are one billing event plus an extra (a possible duplicate). */
export const SAME_EVENT_DAYS = 10;
/** The largest price may be at most this multiple of the smallest for a charge to count as a fixed price. */
export const MAX_PRICE_SPREAD = 2;

export function daysBetween(a: IsoDate, b: IsoDate): number {
  const t = (d: IsoDate) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((t(b) - t(a)) / 86_400_000);
}

const sortCharges = (cs: Charge[]) => [...cs].sort((a, b) => (a.postedOn < b.postedOn ? -1 : a.postedOn > b.postedOn ? 1 : a.id < b.id ? -1 : 1));

export interface Detected {
  cadence: Cadence;
  /** One charge per billing event, oldest first. */
  leads: Charge[];
  /** Charges that landed within SAME_EVENT_DAYS of an earlier one (possible duplicates), with the lead they follow. */
  extras: { charge: Charge; lead: Charge }[];
  lastAmountPence: Pence;
  firstSeenOn: IsoDate;
  lastSeenOn: IsoDate;
}

function gapsOk(leads: Charge[], rule: CadenceRule): boolean {
  if (leads.length < rule.minCharges) return false;
  for (let i = 1; i < leads.length; i++) {
    const g = daysBetween(leads[i - 1].postedOn, leads[i].postedOn);
    if (g < rule.minGap || g > rule.maxGap) return false;
  }
  return true;
}

/** Returns the cadence of a merchant's charges, or null when they do not form a clear recurring pattern. */
export function detectCadence(all: Charge[]): Detected | null {
  const charges = sortCharges(all);
  if (charges.length < 2) return null;
  const amounts = charges.map((c) => c.amountPence);
  if (Math.min(...amounts) <= 0 || Math.max(...amounts) > Math.min(...amounts) * MAX_PRICE_SPREAD) return null;

  const finish = (cadence: Cadence, leads: Charge[], extras: Detected['extras']): Detected => ({
    cadence, leads, extras,
    lastAmountPence: leads[leads.length - 1].amountPence,
    firstSeenOn: charges[0].postedOn,
    lastSeenOn: charges[charges.length - 1].postedOn,
  });

  if (gapsOk(charges, CADENCE_RULES.weekly)) return finish('weekly', charges, []);

  const leads: Charge[] = [];
  const extras: Detected['extras'] = [];
  for (const c of charges) {
    const prev = leads[leads.length - 1];
    if (prev && daysBetween(prev.postedOn, c.postedOn) < SAME_EVENT_DAYS) extras.push({ charge: c, lead: prev });
    else leads.push(c);
  }
  for (const cadence of ['monthly', 'quarterly', 'annual'] as const) {
    if (gapsOk(leads, CADENCE_RULES[cadence])) return finish(cadence, leads, extras);
  }
  return null;
}

/** Exact annual cost in pence from the last charge and cadence. */
export function annualCostPence(cadence: Cadence, lastAmountPence: Pence): Pence {
  return lastAmountPence * CADENCE_RULES[cadence].perYear;
}

/**
 * Monthly equivalent in pence. Exact for monthly; for other cadences it is annual / 12 and `exact` says whether
 * that divides evenly (when not, it is rounded half up and is for display only: the annual figure is the true one).
 */
export function monthlyCostPence(cadence: Cadence, lastAmountPence: Pence): { pence: Pence; exact: boolean } {
  const annual = annualCostPence(cadence, lastAmountPence);
  return { pence: Math.floor((annual * 2 + 12) / 24), exact: annual % 12 === 0 };
}

export interface PriceRise {
  fromPence: Pence;
  toPence: Pence;
  risePence: Pence;
  charge: Charge;
}

/** Every rise between consecutive billing events that is at least `minRisePence` (never below 1). */
export function priceRises(leads: Charge[], minRisePence: Pence): PriceRise[] {
  const min = Math.max(1, minRisePence);
  const out: PriceRise[] = [];
  for (let i = 1; i < leads.length; i++) {
    const rise = leads[i].amountPence - leads[i - 1].amountPence;
    if (rise >= min) out.push({ fromPence: leads[i - 1].amountPence, toPence: leads[i].amountPence, risePence: rise, charge: leads[i] });
  }
  return out;
}
