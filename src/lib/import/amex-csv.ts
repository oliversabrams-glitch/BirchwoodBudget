/**
 * Amex CSV import. The real export format is UNVERIFIED (no sample exists), so nothing here is assumed:
 *  - the user confirms a column mapping (date / description / amount, optional reference / card member / card last 4),
 *    the date format and the sign convention (are charges positive or negative in the file?);
 *  - the confirmed mapping is saved per account together with the header row it was made for, and a file whose headers
 *    do not match is rejected (`header_mismatch`), never mapped by guesswork;
 *  - a CSV prints no balances, so the user enters the statement's opening and closing balance and the reconciliation
 *    gate checks the file against them.
 * Balances are in LEDGER convention: money owed on the card is negative.
 */
import { MoneyParseError, parsePence, type Pence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';
import { fail, type AdapterInput, type ParseResult, type ParsedLine, type StatementAdapter } from './adapter';
import { parseStatementDate } from './dates';
import { daysInMonth, toIso } from '@/lib/cycles';

export const AMEX_CSV_PARSER_VERSION = 'amex-csv/1';

export type CsvDelimiter = ',' | ';' | '\t';
export type CsvDateFormat = 'dd/mm/yyyy' | 'mm/dd/yyyy' | 'yyyy-mm-dd' | 'd MMM yyyy';
export const CSV_DATE_FORMATS: readonly CsvDateFormat[] = ['dd/mm/yyyy', 'mm/dd/yyyy', 'yyyy-mm-dd', 'd MMM yyyy'];

export interface AmexCsvMapping {
  version: 1;
  delimiter: CsvDelimiter;
  /** The header row this mapping was confirmed against (trimmed). A file must present exactly these headers. */
  headers: string[];
  columns: {
    date: string;
    description: string;
    amount: string;
    reference: string | null;
    cardMember: string | null;
    cardLast4: string | null;
  };
  dateFormat: CsvDateFormat;
  /** Confirmed by the user, never assumed. */
  chargesAre: 'positive' | 'negative';
}

export interface AmexCsvOptions {
  mapping: AmexCsvMapping;
  /** Ledger convention (owed = negative), entered by the user from the Amex statement. */
  openingBalancePence: Pence;
  closingBalancePence: Pence;
  periodStart?: IsoDate | null;
  periodEnd?: IsoDate | null;
}

// ---------- tokeniser ----------

/** RFC 4180 style: quoted fields, doubled quotes, CRLF or LF. Returns null on an unterminated quote. */
export function tokenizeCsv(text: string, delimiter: CsvDelimiter): string[][] | null {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let any = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') { inQuotes = true; any = true; continue; }
    if (c === delimiter) { row.push(field); field = ''; any = true; continue; }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      if (any || field !== '') { row.push(field); rows.push(row); }
      row = []; field = ''; any = false;
      continue;
    }
    field += c;
    any = true;
  }
  if (inQuotes) return null;
  if (any || field !== '') { row.push(field); rows.push(row); }
  return rows;
}

export function decodeCsv(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const looksLikeData = (cell: string): boolean => {
  const t = cell.trim();
  if (t === '') return false;
  if (/^[£$€]?-?[\d,]+(\.\d+)?$/.test(t)) return true;
  return /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(t) || parseStatementDate(t) !== null;
};

export interface DetectedCsv {
  delimiter: CsvDelimiter;
  headerRow: number;
  headers: string[];
  dataRowCount: number;
}

/**
 * Finds the header row: the first row with at least 3 non-empty cells none of which looks like a date or a number.
 * Delimiter: the one that yields a header row with the most columns. This is a PROPOSAL the user confirms.
 */
export function detectCsvHeader(text: string): DetectedCsv | null {
  let best: DetectedCsv | null = null;
  for (const delimiter of [',', ';', '\t'] as const) {
    const rows = tokenizeCsv(text, delimiter);
    if (!rows) continue;
    const idx = rows.findIndex((r) => r.filter((c) => c.trim() !== '').length >= 3 && !r.some(looksLikeData));
    if (idx < 0) continue;
    const headers = rows[idx].map((c) => c.trim());
    if (!best || headers.length > best.headers.length) {
      best = { delimiter, headerRow: idx, headers, dataRowCount: rows.slice(idx + 1).filter((r) => r.some((c) => c.trim() !== '')).length };
    }
  }
  return best;
}

/** A starting point for the mapping form, from header names only. The user must confirm it. Never saved as-is. */
export function suggestColumns(headers: readonly string[]): { date: string | null; description: string | null; amount: string | null; reference: string | null; cardMember: string | null; cardLast4: string | null } {
  const pick = (re: RegExp) => headers.find((h) => re.test(h)) ?? null;
  return {
    date: pick(/^date$|date/i),
    description: pick(/description|merchant|details/i),
    amount: pick(/^amount$|amount/i),
    reference: pick(/reference/i),
    cardMember: pick(/card ?member|member/i),
    cardLast4: pick(/(card|account).*(number|no|last)/i),
  };
}

export type MappingCheck = { ok: true } | { ok: false; reason: 'header_mismatch'; detail: string };

/** A file may only be read with a saved mapping if its header row is exactly the one the mapping was confirmed for. */
export function checkHeaders(mapping: AmexCsvMapping, headers: readonly string[]): MappingCheck {
  const same = mapping.headers.length === headers.length && mapping.headers.every((h, i) => h.trim() === headers[i].trim());
  return same ? { ok: true } : { ok: false, reason: 'header_mismatch', detail: 'The column headings in this file differ from the saved mapping. Confirm the mapping again.' };
}

/** Validates a mapping object (from storage or a form). Returns the problem, or null when it is complete and consistent. */
export function validateMapping(m: unknown): string | null {
  if (!m || typeof m !== 'object') return 'No mapping';
  const x = m as Partial<AmexCsvMapping>;
  if (x.version !== 1) return 'Unknown mapping version';
  if (x.delimiter !== ',' && x.delimiter !== ';' && x.delimiter !== '\t') return 'Choose the delimiter';
  if (!Array.isArray(x.headers) || x.headers.length < 3 || x.headers.some((h) => typeof h !== 'string')) return 'Header row missing';
  const c = x.columns;
  if (!c) return 'Columns missing';
  for (const k of ['date', 'description', 'amount'] as const) {
    if (!c[k] || !x.headers.includes(c[k])) return `Choose the ${k} column`;
  }
  const chosen = [c.date, c.description, c.amount, c.reference, c.cardMember, c.cardLast4].filter((v): v is string => !!v);
  for (const v of chosen) if (!x.headers.includes(v)) return 'A mapped column is not in the header row';
  if (new Set(chosen).size !== chosen.length) return 'Each column can be used for one field only';
  if (!x.dateFormat || !CSV_DATE_FORMATS.includes(x.dateFormat)) return 'Choose the date format';
  if (x.chargesAre !== 'positive' && x.chargesAre !== 'negative') return 'Confirm whether charges are positive or negative in the file';
  return null;
}

function parseCsvDate(text: string, fmt: CsvDateFormat): IsoDate | null {
  const t = text.trim();
  const build = (y: number, m: number, d: number): IsoDate | null =>
    m < 1 || m > 12 || d < 1 || y < 1900 || y > 2200 || d > daysInMonth(y, m) ? null : toIso(y, m, d);
  if (fmt === 'd MMM yyyy') return parseStatementDate(t);
  if (fmt === 'yyyy-mm-dd') {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    return m ? build(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (!m) return null;
  return fmt === 'dd/mm/yyyy' ? build(Number(m[3]), Number(m[2]), Number(m[1])) : build(Number(m[3]), Number(m[1]), Number(m[2]));
}

/** Money cell -> integer pence via parsePence only (no float parse). Allows a leading/trailing currency decoration. */
function parseAmountCell(cell: string): Pence | null {
  const t = cell.trim().replace(/\s+/g, '');
  try {
    return parsePence(t);
  } catch (e) {
    if (e instanceof MoneyParseError) return null;
    throw e;
  }
}

export function parseAmexCsv(bytes: Uint8Array, options: AmexCsvOptions): ParseResult {
  const bad = validateMapping(options.mapping);
  if (bad) return fail('mapping_invalid', bad);
  const m = options.mapping;
  const text = decodeCsv(bytes);
  if (text === null) return fail('csv_not_utf8', 'the file is not UTF-8 text');
  const rows = tokenizeCsv(text, m.delimiter);
  if (!rows) return fail('csv_unterminated_quote', 'a quoted field is never closed');
  const headerIdx = rows.findIndex((r) => r.length === m.headers.length && r.every((c, i) => c.trim() === m.headers[i].trim()));
  if (headerIdx < 0) {
    const detected = detectCsvHeader(text);
    const check = detected ? checkHeaders(m, detected.headers) : null;
    return fail('header_mismatch', check && !check.ok ? check.detail : 'No header row matching the saved mapping was found.');
  }
  const col = (name: string | null) => (name ? m.headers.findIndex((h) => h.trim() === name.trim()) : -1);
  const iDate = col(m.columns.date), iDesc = col(m.columns.description), iAmt = col(m.columns.amount);
  const iRef = col(m.columns.reference), iCard = col(m.columns.cardLast4);

  const lines: ParsedLine[] = [];
  const cardEnds = new Set<string>();
  const warnings: string[] = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.every((c) => c.trim() === '')) continue;
    const n = r - headerIdx; // data row number, for messages
    if (row.length !== m.headers.length) return fail('row_width', `data row ${n} has ${row.length} cells but the header has ${m.headers.length}`);
    const postedOn = parseCsvDate(row[iDate], m.dateFormat);
    if (!postedOn) return fail('date_unparseable', `data row ${n}: the date does not match the confirmed format ${m.dateFormat}`);
    const raw = parseAmountCell(row[iAmt]);
    if (raw === null) return fail('amount_unparseable', `data row ${n}: the amount is not a plain money value`);
    const description = row[iDesc].replace(/\s+/g, ' ').trim();
    if (!description) return fail('description_missing', `data row ${n}: the description is empty`);
    const amountPence = raw === 0 ? 0 : m.chargesAre === 'positive' ? -raw : raw;
    let cardLast4: string | null = null;
    if (iCard >= 0) {
      const digits = row[iCard].replace(/\D/g, '');
      cardLast4 = digits.length >= 4 ? digits.slice(-4) : null;
      if (cardLast4) cardEnds.add(cardLast4);
    }
    void iRef; // the reference is read by the staging step when present; it is not needed for the ledger line
    lines.push({
      lineNo: lines.length + 1, postedOn, transactionOn: null, description, amountPence, runningBalancePence: null,
      section: 'account', cardLast4,
    });
  }
  let periodStart = options.periodStart ?? null;
  let periodEnd = options.periodEnd ?? null;
  if (!periodStart || !periodEnd) {
    if (!lines.length) return fail('period_unknown', 'no transactions and no period entered');
    const dates = lines.map((l) => l.postedOn).sort();
    periodStart ??= dates[0];
    periodEnd ??= dates[dates.length - 1];
    warnings.push('The statement period was taken from the first and last transaction dates because none was entered.');
  }
  if (periodStart > periodEnd) return fail('period_invalid', 'the period start is after the period end');
  return {
    ok: true,
    statement: {
      accountLast4: cardEnds.size === 1 ? [...cardEnds][0] : null, institution: 'amex', periodStart, periodEnd,
      openingBalancePence: options.openingBalancePence, closingBalancePence: options.closingBalancePence, lines, warnings,
    },
  };
}

export const amexCsvAdapter: StatementAdapter = {
  id: 'amex-csv',
  sourceFormat: 'amex_csv',
  canParse: (input: AdapterInput) => /\.csv$/i.test(input.fileName),
  async parse(input: AdapterInput): Promise<ParseResult> {
    const o = input.options as AmexCsvOptions | undefined;
    if (!o || !o.mapping) return fail('mapping_required', 'the column mapping and statement balances must be confirmed first');
    if (!Number.isSafeInteger(o.openingBalancePence) || !Number.isSafeInteger(o.closingBalancePence)) {
      return fail('balances_required', 'enter the statement opening and closing balance');
    }
    return parseAmexCsv(input.bytes, o);
  },
};
