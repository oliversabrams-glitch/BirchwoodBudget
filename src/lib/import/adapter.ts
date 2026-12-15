/**
 * Statement adapter interface. The ledger only ever sees a `ParsedStatement`, so a live bank-feed adapter can be
 * added later (it would produce the same shape) without touching the ledger or the reconciliation gate.
 *
 * Binding rules: money is integer pence (1); an adapter that is unsure FAILS with a reason, it never guesses (2).
 */
import type { Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';

export type SourceFormat = 'investec_pdf' | 'amex_csv' | 'amex_pdf';

export interface AdapterInput {
  fileName: string;
  bytes: Uint8Array;
  /** Adapter-specific options (the Amex CSV adapter takes the confirmed column mapping and balances here). */
  options?: unknown;
}

export interface ParsedLine {
  /** 1-based, in statement order (account section first, then card sections). */
  lineNo: number;
  postedOn: IsoDate;
  transactionOn: IsoDate | null;
  description: string;
  /** Signed integer pence: money out is negative. */
  amountPence: Pence;
  /** The balance printed on this line, signed (overdrawn negative), or null when none is printed. */
  runningBalancePence: Pence | null;
  section: 'account' | 'card';
  cardLast4: string | null;
}

export interface ParsedStatement {
  /** Last 4 digits only; the full number is never kept. null = not printed / not determinable. */
  accountLast4: string | null;
  institution: 'investec' | 'amex';
  periodStart: IsoDate;
  periodEnd: IsoDate;
  openingBalancePence: Pence;
  /** As printed (or, for CSVs, as entered by the user from the paper/online statement). */
  closingBalancePence: Pence;
  lines: ParsedLine[];
  warnings: string[];
}

export type ParseResult =
  | { ok: true; statement: ParsedStatement }
  | { ok: false; reason: string; detail?: string };

export interface StatementAdapter {
  id: string;
  sourceFormat: SourceFormat;
  /** Cheap, synchronous check on file name / magic bytes. It does not promise the parse will succeed. */
  canParse(input: AdapterInput): boolean;
  parse(input: AdapterInput): Promise<ParseResult>;
}

export function fail(reason: string, detail?: string): { ok: false; reason: string; detail?: string } {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

export function isPdf(bytes: Uint8Array): boolean {
  // %PDF- within the first 1024 bytes (the spec allows leading junk).
  const head = bytes.subarray(0, Math.min(bytes.length, 1024));
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
  }
  return false;
}
