/**
 * Investec statement PDF parser (server-side, integer pence).
 *
 * Works on positioned text items (see pdf-text.ts), never on guessed keywords:
 *  - A transaction starts on a date item in the date column: `dd.mm.yyyy` (older layout) or `d MMM yyyy` (mid-2026
 *    layout). A second date straight after it (before any description or amount) is the transaction date.
 *  - Description lines are everything in the details column until the next date. `~~...` tokens are stripped.
 *  - Amounts are assigned to the Money out / Money in / Balance column by the position of their RIGHT edge relative to
 *    the column headings. A `DR` suffix on a balance means overdrawn (negative).
 *  - Direction (in or out) comes from the column; where the printed balance proves the direction it must AGREE
 *    (disagreement fails the parse). If the column is unclear the balance change decides, and if that cannot prove it
 *    either, the parse fails (`direction_undeterminable`). There is no keyword fallback.
 *  - BROUGHT FORWARD / CARRIED FORWARD rows carry the opening / closing balances.
 *  - Card-transaction sections ("Card Transactions for ...") are detected. Their layout has NOT been seen in a real
 *    statement, so lines are only accepted when the section's own structure reconciles them (own header with
 *    Money out / Money in columns, one amount per row, and printed Total line equal to the sum of the rows).
 *    Anything else fails with `card_section_layout_unverified`.
 */
import { parsePence } from '@/lib/money';
import type { IsoDate } from '@/lib/types';
import { fail, isPdf, type AdapterInput, type ParseResult, type ParsedLine, type StatementAdapter } from './adapter';
import { parseStatementDate } from './dates';
import { extractTextItems, type PdfTextItem } from './pdf-text';

export const INVESTEC_PARSER_VERSION = 'investec-pdf/1';

/** An amount's right edge may sit this far (PDF points) from its column heading's right edge. */
const COLUMN_TOLERANCE = 28;
const SAME_LINE = 2;

interface Line { text: string; first: number; last: number; page: number; y: number }

/** Group consecutive items that share a baseline into text lines (a space is inserted at visible gaps). */
function groupLines(items: readonly PdfTextItem[]): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  let prev: PdfTextItem | null = null;
  items.forEach((it, idx) => {
    if (cur && prev && prev.page === it.page && Math.abs(prev.y - it.y) <= SAME_LINE) {
      const gap = it.x - (prev.x + prev.width);
      const needSpace = gap > 1.5 && !/\s$/.test(cur.text) && !/^\s/.test(it.str);
      cur.text += (needSpace ? ' ' : '') + it.str;
      cur.last = idx;
    } else {
      cur = { text: it.str, first: idx, last: idx, page: it.page, y: it.y };
      lines.push(cur);
    }
    prev = it;
  });
  return lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }));
}

interface Money { pence: number; suffix: 'CR' | 'DR' | null }

function parseMoneyToken(s: string): Money | null {
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\s?(CR|DR)?$/i.exec(s.trim());
  if (!m) return null;
  return { pence: parsePence(`${m[1]}.${m[2]}`), suffix: m[3] ? (m[3].toUpperCase() as 'CR' | 'DR') : null };
}

/** A printed balance: DR = overdrawn = negative; CR or no suffix = positive. */
function signedBalance(m: Money): number {
  return m.suffix === 'DR' && m.pence !== 0 ? -m.pence : m.pence;
}

const HEADER_LABEL = /^(Posting date|Transaction date|Transaction details|Money out|Money in|Balance)$/i;
const DATE_COLUMN_NOISE = /^(Investec Bank plc|Prudential|Page\s|Posting date|Balance brought|Balance carried|Balance as at|Transaction date|Transaction details|Money out|Money in|Balance$)/i;
const FOOTER_START = /^Investec Bank plc/i;
const INFO_START = /^Important information/i;
const PAGE_NO = /^Page \d+( of \d+)?$/i;
const FORWARD = /^(?:balance\s+)?(brought|carried)\s+forward$/i;
const CARD_MARKER = /^Card Transactions for\b/i;

interface Header {
  descLeft: number;
  outRight: number | null;
  inRight: number | null;
  balRight: number | null;
  /** x from which text counts as amount-area text. */
  amountLeft: number;
  /** stream index of the last header cell. */
  lastIdx: number;
}

function findHeader(items: readonly PdfTextItem[], need: 'main' | 'card'): Header | null {
  const find = (label: string, from: number) => {
    for (let i = from; i < items.length; i++) if (items[i].str.trim().toLowerCase() === label) return i;
    return -1;
  };
  const d = find('transaction details', 0);
  if (d < 0) return null;
  const same = (i: number) => i >= 0 && items[i].page === items[d].page && Math.abs(items[i].y - items[d].y) <= SAME_LINE;
  const o = find('money out', d);
  const i = find('money in', d);
  const b = find('balance', d);
  const hasO = same(o), hasI = same(i), hasB = same(b);
  if (need === 'main' && !(hasO && hasI && hasB)) return null;
  if (need === 'card' && !(hasO || hasI)) return null;
  const right = (k: number) => items[k].x + items[k].width;
  const lefts = [hasO ? items[o].x : Infinity, hasI ? items[i].x : Infinity, hasB ? items[b].x : Infinity];
  return {
    descLeft: items[d].x,
    outRight: hasO ? right(o) : null,
    inRight: hasI ? right(i) : null,
    balRight: hasB ? right(b) : null,
    amountLeft: Math.min(...lefts) - 40,
    lastIdx: Math.max(d, hasO ? o : 0, hasI ? i : 0, hasB ? b : 0),
  };
}

type AmountCol = 'out' | 'in' | 'bal' | null;

function nearestColumn(h: Header, right: number): AmountCol {
  const cols: [AmountCol, number | null][] = [['out', h.outRight], ['in', h.inRight], ['bal', h.balRight]];
  let best: AmountCol = null;
  let bestD = Infinity;
  for (const [name, edge] of cols) {
    if (edge === null) continue;
    const dist = Math.abs(edge - right);
    if (dist < bestD) { bestD = dist; best = name; }
  }
  return bestD <= COLUMN_TOLERANCE ? best : null;
}

interface RawAmount { col: AmountCol; money: Money }
interface RawRow {
  date: IsoDate;
  txDate: IsoDate | null;
  desc: { y: number; text: string }[];
  amounts: RawAmount[];
  totalLabel: boolean;
}

function cleanDescription(row: RawRow): string {
  const lines: string[] = [];
  let lastY: number | null = null;
  for (const d of row.desc) {
    if (lastY !== null && Math.abs(d.y - lastY) <= SAME_LINE) lines[lines.length - 1] += d.text;
    else lines.push(d.text);
    lastY = d.y;
  }
  return lines.join(' ').replace(/~~\S*/g, ' ').replace(/\s+/g, ' ').trim();
}

class Failure extends Error {
  constructor(public reason: string, public detail?: string) { super(reason); }
}

/** Shared row scanner. Returns the raw rows of one table (main section or one card section). */
function scanRows(items: readonly PdfTextItem[], h: Header, kind: 'main' | 'card'): RawRow[] {
  const rows: RawRow[] = [];
  let cur: RawRow | null = null;
  let skipping = false;
  let footerPage = -1;
  let started = false;
  const push = () => { if (cur) rows.push(cur); cur = null; };
  for (let idx = h.lastIdx + 1; idx < items.length; idx++) {
    const it = items[idx];
    const t = it.str.trim();
    if (!t) continue;
    if (it.page === footerPage) continue;
    if (FOOTER_START.test(t)) { footerPage = it.page; push(); skipping = true; continue; }
    if (PAGE_NO.test(t) || HEADER_LABEL.test(t)) continue;
    if (INFO_START.test(t)) { push(); skipping = true; continue; }
    const col = it.x < h.descLeft - 6 ? 'date' : it.x < h.amountLeft ? 'desc' : 'amt';
    const date = col === 'amt' ? null : parseStatementDate(t);
    if (skipping && !(col === 'date' && date)) continue;
    if (col === 'date' && !date && kind === 'main' && /^Total\b/i.test(t)) { push(); skipping = true; continue; }
    if (col === 'date' && !date && DATE_COLUMN_NOISE.test(t)) continue;

    if (date) {
      if (cur && cur.amounts.length === 0 && cur.desc.length === 0 && cur.txDate === null && !cur.totalLabel) {
        cur.txDate = date;
        continue;
      }
      push();
      cur = { date, txDate: null, desc: [], amounts: [], totalLabel: false };
      skipping = false;
      started = true;
      continue;
    }
    if (!started) continue;
    if (col === 'date') {
      if (kind === 'card' && /^Total\b/i.test(t)) {
        push();
        cur = { date: '', txDate: null, desc: [], amounts: [], totalLabel: true };
        continue;
      }
      throw new Failure('unrecognised_text', 'text in the date column that is neither a date nor known page furniture');
    }
    if (!cur) throw new Failure('unrecognised_text', 'text outside any transaction row');
    if (col === 'desc') {
      cur.desc.push({ y: it.y, text: it.str });
      continue;
    }
    // amount area
    if (/^(CR|DR)$/i.test(t) && cur.amounts.length) {
      const last = cur.amounts[cur.amounts.length - 1];
      if (last.money.suffix) throw new Failure('unrecognised_amount_text', 'duplicate CR/DR marker');
      last.money = { ...last.money, suffix: t.toUpperCase() as 'CR' | 'DR' };
      continue;
    }
    const money = parseMoneyToken(t);
    if (!money) throw new Failure('unrecognised_amount_text', 'unparseable text in the amount columns');
    cur.amounts.push({ col: nearestColumn(h, it.x + it.width), money });
  }
  push();
  return rows;
}

function lastFour(digits: string): string | null {
  const d = digits.replace(/\D/g, '');
  return d.length >= 4 ? d.slice(-4) : null;
}

function readHeaderFacts(lines: readonly Line[]): { period: { start: IsoDate; end: IsoDate } | null; last4: string | null; warnings: string[] } {
  const warnings: string[] = [];
  const text = lines.map((l) => l.text).join('\n');
  let period: { start: IsoDate; end: IsoDate } | null = null;
  const p = /for the period\s+(\d{1,2}[ .]\S+[ .]\d{4})\s+to\s+(\d{1,2}[ .]\S+[ .]\d{4})/i.exec(text);
  if (p) {
    const s = parseStatementDate(p[1].replace(/\s+/g, ' '));
    const e = parseStatementDate(p[2].replace(/\s+/g, ' '));
    if (s && e && s <= e) period = { start: s, end: e };
  }
  const acct = /Account number\s+([0-9][0-9/ ]*)/i.exec(text);
  const iban = /IBAN\s+[A-Z]{2}\d{2}[A-Z]{4}(\d+)/.exec(text);
  const fromAcct = acct ? lastFour(acct[1]) : null;
  const fromIban = iban ? lastFour(iban[1]) : null;
  let last4: string | null = fromAcct ?? fromIban;
  if (fromAcct && fromIban && fromAcct !== fromIban) {
    last4 = null;
    warnings.push('The account number and the IBAN printed on the statement disagree, so the account could not be identified.');
  } else if (!last4) {
    warnings.push('No account number found on the statement: the account must be chosen by you.');
  }
  return { period, last4, warnings };
}

interface CardParse { lines: ParsedLine[] }

function parseCardSection(
  segment: readonly PdfTextItem[], markerText: string, startLineNo: number,
): CardParse {
  const unverified = (detail: string) => new Failure('card_section_layout_unverified', detail);
  const h = findHeader(segment, 'card');
  if (!h) throw unverified('the card section has no Money out / Money in column headings of its own');
  if (h.balRight !== null) throw unverified('the card section prints a balance column, which has not been seen in a real statement');
  const cardLast4 = (() => {
    const m = /(?:^|\s)((?:[0-9*Xx\u2022-]{2,}\s?)+)$/.exec(markerText);
    return m && /\d{4}\s*$/.test(m[1]) ? lastFour(m[1]) : null;
  })();
  let rows: RawRow[];
  try { rows = scanRows(segment, h, 'card'); } catch (e) {
    if (e instanceof Failure) throw unverified(e.detail ?? e.reason);
    throw e;
  }
  const lines: ParsedLine[] = [];
  let sumOut = 0, sumIn = 0;
  let total: { out: number | null; in: number | null } | null = null;
  for (const r of rows) {
    if (r.totalLabel) {
      if (total) throw unverified('more than one total line');
      const t: { out: number | null; in: number | null } = { out: null, in: null };
      for (const a of r.amounts) {
        if (a.money.suffix) throw unverified('suffix on a section total');
        if (a.col === 'out' && t.out === null) t.out = a.money.pence;
        else if (a.col === 'in' && t.in === null) t.in = a.money.pence;
        else throw unverified('section total is not in a Money out / Money in column');
      }
      if (t.out === null && t.in === null) throw unverified('total line has no amount');
      total = t;
      continue;
    }
    if (total) throw unverified('rows after the total line');
    if (r.amounts.length !== 1 || r.amounts[0].money.suffix || (r.amounts[0].col !== 'out' && r.amounts[0].col !== 'in')) {
      throw unverified('a card row does not have exactly one amount in a Money out / Money in column');
    }
    const a = r.amounts[0];
    const out = a.col === 'out';
    if (out) sumOut += a.money.pence; else sumIn += a.money.pence;
    lines.push({
      lineNo: startLineNo + lines.length, postedOn: r.date, transactionOn: r.txDate, description: cleanDescription(r),
      amountPence: out && a.money.pence !== 0 ? -a.money.pence : a.money.pence, runningBalancePence: null, section: 'card', cardLast4,
    });
  }
  if (!total) throw unverified('no printed section total to reconcile the card lines against');
  if ((h.outRight !== null ? (total.out ?? 0) : 0) !== sumOut || (h.inRight !== null ? (total.in ?? 0) : 0) !== sumIn) {
    throw unverified('the card lines do not add up to the printed section total');
  }
  return { lines };
}

/** Parse already-extracted text items. Pure and synchronous: this is what the unit tests exercise. */
export function parseInvestecItems(items: readonly PdfTextItem[]): ParseResult {
  try {
    return parseInner(items);
  } catch (e) {
    if (e instanceof Failure) return fail(e.reason, e.detail);
    throw e;
  }
}

function parseInner(all: readonly PdfTextItem[]): ParseResult {
  const lines = groupLines(all);
  const facts = readHeaderFacts(lines);
  if (!facts.period) return fail('period_not_found', 'the statement period ("for the period ... to ...") was not found');

  // Split at card-section markers.
  const markers = lines.filter((l) => CARD_MARKER.test(l.text));
  const mainEnd = markers.length ? markers[0].first : all.length;
  const main = all.slice(0, mainEnd);

  const h = findHeader(main, 'main');
  if (!h) return fail('table_header_not_found', 'no Transaction details / Money out / Money in / Balance heading row');
  const rows = scanRows(main, h, 'main');

  const out: ParsedLine[] = [];
  let opening: number | null = null;
  let closing: number | null = null;
  let closingFinal = false;
  let running = 0;

  for (const r of rows) {
    const description = cleanDescription(r);
    const fwd = FORWARD.exec(description);
    if (fwd) {
      if (r.amounts.length !== 1 || r.amounts[0].col !== 'bal') return fail('forward_row_malformed', 'a brought/carried forward row must carry exactly one balance');
      const bal = signedBalance(r.amounts[0].money);
      if (fwd[1].toLowerCase() === 'brought') {
        if (opening === null && out.length === 0) { opening = bal; running = bal; }
      } else {
        closing = bal;
        closingFinal = true;
      }
      continue;
    }
    if (opening === null) return fail('opening_balance_missing', 'the first row is not a brought forward balance');
    closingFinal = false;
    const flows = r.amounts.filter((a) => a.col !== 'bal');
    const bals = r.amounts.filter((a) => a.col === 'bal');
    if (flows.length !== 1 || bals.length > 1) return fail('row_amount_layout', `row ${out.length + 1} does not have exactly one money amount and at most one balance`);
    const flow = flows[0];
    if (flow.money.suffix) return fail('unexpected_suffix_on_amount', `row ${out.length + 1}: CR/DR on a money in/out amount has no defined meaning`);
    const printedBal = bals.length ? signedBalance(bals[0].money) : null;
    const abs = flow.money.pence;

    const columnDir: 'in' | 'out' | null = flow.col === 'in' ? 'in' : flow.col === 'out' ? 'out' : null;
    let balanceDir: 'in' | 'out' | null = null;
    if (printedBal !== null && abs !== 0) {
      const delta = printedBal - running;
      balanceDir = delta === abs ? 'in' : delta === -abs ? 'out' : null;
    }
    if (columnDir && balanceDir && columnDir !== balanceDir) {
      return fail('direction_conflict', `row ${out.length + 1}: the column and the running-balance change disagree on money in or out`);
    }
    const dir = columnDir ?? balanceDir;
    if (!dir && abs !== 0) return fail('direction_undeterminable', `row ${out.length + 1}: cannot tell money in from money out from the columns or the balance`);
    const amountPence = abs === 0 ? 0 : dir === 'in' ? abs : -abs;
    running += amountPence;
    out.push({
      lineNo: out.length + 1, postedOn: r.date, transactionOn: r.txDate, description, amountPence,
      runningBalancePence: printedBal, section: 'account', cardLast4: null,
    });
  }
  if (opening === null) return fail('opening_balance_missing', 'no BROUGHT FORWARD balance found');
  if (closing === null || !closingFinal) return fail('closing_balance_missing', 'no CARRIED FORWARD balance after the last transaction');

  // Card sections (assumed layout, see header comment): each must reconcile against its own printed total.
  markers.forEach((m, k) => {
    const end = k + 1 < markers.length ? markers[k + 1].first : all.length;
    const seg = all.slice(m.first, end);
    const card = parseCardSection(seg, m.text, out.length + 1);
    out.push(...card.lines);
  });

  const warnings = [...facts.warnings];
  if (markers.length) warnings.push(`${markers.length} card transaction section(s) were included in the reconciliation.`);
  return {
    ok: true,
    statement: {
      accountLast4: facts.last4, institution: 'investec', periodStart: facts.period.start, periodEnd: facts.period.end,
      openingBalancePence: opening, closingBalancePence: closing, lines: out, warnings,
    },
  };
}

export const investecPdfAdapter: StatementAdapter = {
  id: 'investec-pdf',
  sourceFormat: 'investec_pdf',
  canParse: (input: AdapterInput) => /\.pdf$/i.test(input.fileName) && isPdf(input.bytes),
  async parse(input: AdapterInput): Promise<ParseResult> {
    if (!isPdf(input.bytes)) return fail('not_a_pdf');
    let items: PdfTextItem[];
    try {
      items = await extractTextItems(input.bytes);
    } catch {
      return fail('pdf_unreadable', 'the PDF could not be read');
    }
    if (!items.some((i) => i.str.trim())) return fail('no_text_in_pdf', 'the PDF has no text layer (a scan?)');
    if (!items.some((i) => /Investec/i.test(i.str))) return fail('not_investec_statement', 'the PDF does not look like an Investec statement');
    return parseInvestecItems(items);
  },
};
