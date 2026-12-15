/** Shared cross-lane types. */
export type { Pence } from './money';

/** Calendar date, `YYYY-MM-DD`. No timezone. */
export type IsoDate = string;

/** Budget cycle id: `YYYY-MM` of the month the cycle ENDS in. */
export type CycleId = string;

/** Budget buckets (categories.bucket). 'income' and 'transfer' are outside the budget. */
export type Bucket = 'fixed' | 'non_monthly' | 'flexible' | 'income' | 'transfer';

/** The three budgeted buckets. */
export type BudgetBucket = 'fixed' | 'non_monthly' | 'flexible';

export class NotImplemented extends Error {
  constructor(what: string) {
    super(`Not implemented: ${what}`);
    this.name = 'NotImplemented';
  }
}
