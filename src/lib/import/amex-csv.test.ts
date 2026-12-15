import { describe, expect, it } from 'vitest';
import { amexCsvAdapter, checkHeaders, detectCsvHeader, parseAmexCsv, tokenizeCsv, validateMapping, type AmexCsvMapping } from './amex-csv';
import { amexPdfAdapter } from './amex-pdf';
import { reconcile } from './reconcile';

const enc = (s: string) => new TextEncoder().encode(s);
const MAPPING: AmexCsvMapping = {
  version: 1, delimiter: ',', headers: ['Date', 'Description', 'Card Member', 'Account #', 'Amount'],
  columns: { date: 'Date', description: 'Description', amount: 'Amount', reference: null, cardMember: 'Card Member', cardLast4: 'Account #' },
  dateFormat: 'dd/mm/yyyy', chargesAre: 'positive',
};
const FILE = [
  'Date,Description,Card Member,Account #,Amount',
  '03/07/2026,"TEST, SHOP ""ONE""",TEST PERSON,-11004,"1,234.56"',
  '05/07/2026,PAYMENT RECEIVED,TEST PERSON,-11004,-1000.00',
].join('\n');
const opts = (m = MAPPING) => ({ mapping: m, openingBalancePence: -100000, closingBalancePence: -123456 });

describe('CSV tokenizer', () => {
  it('handles quotes, doubled quotes, embedded delimiters, CRLF and a BOM', () => {
    expect(tokenizeCsv('﻿a,"b,c","d""e"\r\nx,y,z\r\n', ',')).toEqual([['a', 'b,c', 'd"e'], ['x', 'y', 'z']]);
  });
  it('returns null for an unterminated quote', () => {
    expect(tokenizeCsv('a,"b\nc', ',')).toBeNull();
  });
});

describe('header detection', () => {
  it('skips preamble lines and finds the header row and delimiter', () => {
    const d = detectCsvHeader(`Statement for TEST\n\nDate;Description;Amount\n01/07/2026;X;1.00\n`)!;
    expect(d).toMatchObject({ delimiter: ';', headerRow: 1, headers: ['Date', 'Description', 'Amount'], dataRowCount: 1 });
  });
  it('returns null when nothing looks like a header', () => {
    expect(detectCsvHeader('01/07/2026,1.00,2.00\n')).toBeNull();
  });
});

describe('Amex CSV mapping', () => {
  it('parses with the confirmed mapping: charges positive in the file become money out, payments money in', () => {
    const r = parseAmexCsv(enc(FILE), opts());
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines.map((l) => [l.postedOn, l.description, l.amountPence])).toEqual([
      ['2026-07-03', 'TEST, SHOP "ONE"', -123456], ['2026-07-05', 'PAYMENT RECEIVED', 100000],
    ]);
    expect(r.statement.accountLast4).toBe('1004');
    expect(r.statement.warnings.join(' ')).toMatch(/period/);
    expect(reconcile({ openingBalancePence: -100000, closingBalancePence: -123456, lines: r.statement.lines }).ties).toBe(true);
  });

  it('uses the user-confirmed sign convention, never an assumed one', () => {
    const r = parseAmexCsv(enc(FILE), opts({ ...MAPPING, chargesAre: 'negative' }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines.map((l) => l.amountPence)).toEqual([123456, -100000]);
    const rec = reconcile({ openingBalancePence: -100000, closingBalancePence: -123456, lines: r.statement.lines });
    expect(rec.ties).toBe(false); // the wrong convention cannot slip through the gate
  });

  it('rejects a file whose headers do not match the saved mapping', () => {
    const changed = FILE.replace('Card Member', 'Member');
    expect(parseAmexCsv(enc(changed), opts())).toMatchObject({ ok: false, reason: 'header_mismatch' });
    expect(checkHeaders(MAPPING, ['Date', 'Description', 'Amount'])).toMatchObject({ ok: false, reason: 'header_mismatch' });
    expect(checkHeaders(MAPPING, MAPPING.headers)).toEqual({ ok: true });
  });

  it('fails on a date in the wrong format, a non-money amount, or a short row, naming the row but not its content', () => {
    const base = FILE.split('\n');
    expect(parseAmexCsv(enc([base[0], '2026-07-03,X,Y,1,5.00'].join('\n')), opts())).toMatchObject({ ok: false, reason: 'date_unparseable', detail: expect.stringContaining('row 1') });
    expect(parseAmexCsv(enc([base[0], '03/07/2026,X,Y,1,5.5'].join('\n')), opts())).toMatchObject({ ok: false, reason: 'amount_unparseable' });
    expect(parseAmexCsv(enc([base[0], '03/07/2026,X,5.00'].join('\n')), opts())).toMatchObject({ ok: false, reason: 'row_width' });
    expect(parseAmexCsv(enc([base[0], '03/07/2026,,Y,1,5.00'].join('\n')), opts())).toMatchObject({ ok: false, reason: 'description_missing' });
  });

  it('keeps the date format exactly as confirmed (mm/dd is not read as dd/mm)', () => {
    const r = parseAmexCsv(enc([FILE.split('\n')[0], '07/03/2026,X,Y,1,5.00'].join('\n')), opts({ ...MAPPING, dateFormat: 'mm/dd/yyyy' }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines[0].postedOn).toBe('2026-07-03');
    expect(parseAmexCsv(enc([FILE.split('\n')[0], '31/07/2026,X,Y,1,5.00'].join('\n')), opts({ ...MAPPING, dateFormat: 'mm/dd/yyyy' }))).toMatchObject({ ok: false, reason: 'date_unparseable' });
  });

  it('requires a complete, consistent mapping with an explicit sign convention', () => {
    expect(validateMapping(MAPPING)).toBeNull();
    expect(validateMapping({ ...MAPPING, chargesAre: undefined })).toMatch(/charges/);
    expect(validateMapping({ ...MAPPING, columns: { ...MAPPING.columns, amount: 'Nope' } })).toMatch(/amount/);
    expect(validateMapping({ ...MAPPING, columns: { ...MAPPING.columns, description: 'Date' } })).toMatch(/one field/);
    expect(parseAmexCsv(enc(FILE), opts({ ...MAPPING, chargesAre: undefined as never }))).toMatchObject({ ok: false, reason: 'mapping_invalid' });
  });

  it('the adapter needs the mapping and both balances; the PDF fallback is unverified', async () => {
    expect(await amexCsvAdapter.parse({ fileName: 'a.csv', bytes: enc(FILE) })).toMatchObject({ ok: false, reason: 'mapping_required' });
    expect(await amexCsvAdapter.parse({ fileName: 'a.csv', bytes: enc(FILE), options: { mapping: MAPPING } })).toMatchObject({ ok: false, reason: 'balances_required' });
    expect(await amexPdfAdapter.parse({ fileName: 'a.pdf', bytes: enc('%PDF-1.4') })).toEqual({ ok: false, reason: 'amex_pdf_unverified', detail: expect.any(String) });
  });
});
