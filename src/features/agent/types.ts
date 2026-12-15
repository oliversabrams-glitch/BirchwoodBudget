import type { Pence } from '@/lib/money';

/** A figure the ledger can stand behind: pence plus the transaction rows it comes from. */
export interface Fact {
  label: string;
  /** Signed or unsigned: comparisons use the absolute value (spend is stored negative, shown positive). */
  pence: Pence;
  /** Source rows. May be empty for a figure that is not a sum of rows (a budget amount, a pot target). */
  transactionIds: string[];
  /** Where to look instead of `/query?tx=...` (e.g. a filtered Query link), when the ids alone would not show the total. */
  href?: string;
}

/** What the model hands back through `final_answer`. */
export interface CitedFigure {
  label: string;
  pence: Pence;
  transactionIds: string[];
}

export type VerificationBasis = 'sum_of_rows' | 'tool_result';

export interface VerifiedFigure extends CitedFigure {
  verified: boolean;
  basis: VerificationBasis | null;
  /** Why it is unverified (shown to the user). */
  reason: string | null;
  /** Link to the source rows. */
  href: string;
}

export interface ToolCallLog {
  name: string;
  input: unknown;
  isError: boolean;
}

export type AskOutcome = 'answered' | 'refused' | 'truncated' | 'no_answer' | 'error' | 'not_configured';

export interface AskResult {
  outcome: AskOutcome;
  /** User-facing text: the answer, or the reason there is none. */
  text: string;
  figures: VerifiedFigure[];
  /** Pound amounts in the text that no verified figure backs. Shown as a warning. */
  unbackedAmounts: string[];
  toolCalls: ToolCallLog[];
}
