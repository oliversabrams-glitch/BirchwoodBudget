/**
 * Synthetic statement PDFs for tests (invented merchants, amounts and account numbers; nothing from a real statement).
 * The layout mimics the Investec statement structure the parser understands: a date column, a details column and
 * right-aligned Money out / Money in / Balance columns, with page furniture.
 */
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

export interface SynthRow {
  date: string;
  txDate?: string;
  desc?: string[];
  out?: string;
  in?: string;
  bal?: string;
  /** Put the money amount at this x (right edge) instead of in its column, to make the column unclear. */
  amountRightEdge?: number;
  /** Draw the money amount under the Money in/out column named here, whatever its real direction. */
  forceColumn?: 'out' | 'in';
}

export interface SynthCardSection {
  marker: string;
  header?: boolean;
  rows: SynthRow[];
  totalOut?: string;
  totalIn?: string;
}

export interface SynthOptions {
  /** Text of the period, e.g. ['24 July 2026', '23 August 2026'] */
  period?: [string, string] | null;
  accountNumber?: string | null;
  iban?: string | null;
  /** Rows per page. */
  pages: SynthRow[][];
  card?: SynthCardSection;
  bank?: string;
}

const OUT_RIGHT = 443;
const IN_RIGHT = 500;
const BAL_RIGHT = 572;

export async function buildInvestecPdf(o: SynthOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 8;
  const total = o.pages.length + (o.card ? 1 : 0);
  const put = (page: PDFPage, text: string, x: number, y: number) => page.drawText(text, { x, y, size, font });
  const right = (page: PDFPage, text: string, edge: number, y: number) => put(page, text, edge - font.widthOfTextAtSize(text, size), y);

  const header = (page: PDFPage, y: number, moneyIn = true, bal = true) => {
    put(page, 'Posting date', 21, y);
    put(page, 'Transaction details', 99, y);
    put(page, 'Money out', OUT_RIGHT - font.widthOfTextAtSize('Money out', size), y);
    if (moneyIn) put(page, 'Money in', IN_RIGHT + 2 - font.widthOfTextAtSize('Money in', size), y);
    if (bal) put(page, 'Balance', BAL_RIGHT - font.widthOfTextAtSize('Balance', size), y);
  };
  const row = (page: PDFPage, r: SynthRow, y: number, f: PDFFont) => {
    void f;
    put(page, r.date, 25, y);
    if (r.txDate) put(page, r.txDate, 104, y);
    (r.desc ?? []).forEach((d, i, a) => put(page, d, 104, y + 5 * (a.length - 1) - 10 * i));
    const money = r.out ?? r.in;
    if (money !== undefined) {
      const isOut = r.forceColumn ? r.forceColumn === 'out' : r.out !== undefined;
      const edge = r.amountRightEdge ?? (isOut ? OUT_RIGHT : IN_RIGHT);
      right(page, money, edge, y);
    }
    if (r.bal !== undefined) right(page, r.bal, BAL_RIGHT, y);
  };
  const footer = (page: PDFPage, n: number) => {
    right(page, `Page ${n} of ${total}`, 560, 42);
    put(page, `${o.bank ?? 'Investec Bank plc'} (Registered No. 000000). Registered office: 1 Example Street, London.`, 25, 42);
    put(page, 'Prudential Regulation Authority notice text continues here.', 25, 32);
    put(page, 'More regulatory text.', 25, 22);
  };

  o.pages.forEach((rows, idx) => {
    const page = doc.addPage([595, 842]);
    if (idx === 0) {
      put(page, 'Statement', 444, 792);
      put(page, 'Investec Example Account', 401, 717);
      if (o.accountNumber) put(page, `Account number ${o.accountNumber}`, 367, 705);
      if (o.iban) put(page, `IBAN ${o.iban}`, 413, 670);
      if (o.period) {
        put(page, 'Statement number 7 for the period ', 20, 564);
        put(page, `${o.period[0]} to ${o.period[1]}`, 170, 564);
      }
      put(page, 'Transactions', 20, 525);
    } else {
      put(page, 'Statement continued', 20, 800);
    }
    const headerY = idx === 0 ? 504 : 760;
    header(page, headerY);
    let y = headerY - 26;
    for (const r of rows) {
      row(page, r, y, font);
      y -= 14 + 10 * Math.max(0, (r.desc?.length ?? 1) - 1) + 12;
    }
    if (idx === o.pages.length - 1) {
      put(page, 'Important information about this statement and your account', 20, 201);
      put(page, 'Some regulatory wording goes in this paragraph.', 20, 182);
    }
    footer(page, idx + 1);
  });

  if (o.card) {
    const page = doc.addPage([595, 842]);
    put(page, o.card.marker, 20, 780);
    if (o.card.header !== false) header(page, 750, true, false);
    let y = 720;
    for (const r of o.card.rows) { row(page, r, y, font); y -= 28; }
    if (o.card.totalOut !== undefined || o.card.totalIn !== undefined) {
      put(page, 'Total', 25, y);
      if (o.card.totalOut !== undefined) right(page, o.card.totalOut, OUT_RIGHT, y);
      if (o.card.totalIn !== undefined) right(page, o.card.totalIn, IN_RIGHT, y);
    }
    footer(page, total);
  }
  return doc.save();
}
