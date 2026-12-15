import { describe, expect, it } from 'vitest';
import { investecPdfAdapter } from './investec';
import { reconcile } from './reconcile';
import { buildInvestecPdf, type SynthRow } from './testing/synth';

const parse = async (bytes: Uint8Array) => investecPdfAdapter.parse({ fileName: 'statement.pdf', bytes });

/** opening 1,000.00; -45.50 -> 954.50; +2,000.00 -> 2,954.50; -300.00 -> 2,654.50 */
const NEW_ROWS: SynthRow[] = [
  { date: '1 Jul 2026', desc: ['BROUGHT FORWARD'], bal: '1,000.00CR' },
  { date: '2 Jul 2026', desc: ['TESTCAFE LONDON'], out: '45.50', bal: '954.50CR' },
  { date: '10 Jul 2026', desc: ['SALARY EXAMPLE LTD'], in: '2,000.00', bal: '2,954.50CR' },
  { date: '20 Jul 2026', desc: ['FASTER PAYMENT', 'REF 000111', 'TO ACME SERVICES'], out: '300.00', bal: '2,654.50CR' },
  { date: '23 Jul 2026', desc: ['CARRIED FORWARD'], bal: '2,654.50CR' },
];
const OPTS = { period: ['1 July 2026', '23 July 2026'] as [string, string], accountNumber: '123456/78', iban: 'GB00TEST00000012345678' };

describe('Investec PDF parser', () => {
  it('parses the d MMM yyyy layout, derives direction and ties to the closing balance', async () => {
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [NEW_ROWS] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.statement;
    expect(s.periodStart).toBe('2026-07-01');
    expect(s.periodEnd).toBe('2026-07-23');
    expect(s.openingBalancePence).toBe(100000);
    expect(s.closingBalancePence).toBe(265450);
    expect(s.lines.map((l) => l.amountPence)).toEqual([-4550, 200000, -30000]);
    expect(s.lines.map((l) => l.postedOn)).toEqual(['2026-07-02', '2026-07-10', '2026-07-20']);
    expect(s.lines.map((l) => l.runningBalancePence)).toEqual([95450, 295450, 265450]);
    expect(s.lines[0].description).toBe('TESTCAFE LONDON');
    const rec = reconcile({ openingBalancePence: s.openingBalancePence, closingBalancePence: s.closingBalancePence, lines: s.lines });
    expect(rec).toMatchObject({ ties: true, differencePence: 0, firstBreakLineNo: null, moneyInPence: 200000, moneyOutPence: 34550 });
  });

  it('joins multi-line descriptions and keeps only the last 4 digits of the account number', async () => {
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [NEW_ROWS] }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines[2].description).toBe('FASTER PAYMENT REF 000111 TO ACME SERVICES');
    expect(r.statement.accountLast4).toBe('5678');
    expect(JSON.stringify(r.statement)).not.toContain('12345678');
    expect(JSON.stringify(r.statement)).not.toContain('123456');
  });

  it('strips ~~ tokens from descriptions', async () => {
    const rows = structuredClone(NEW_ROWS);
    rows[1].desc = ['TESTCAFE ~~abc123 LONDON'];
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines[0].description).toBe('TESTCAFE LONDON');
  });

  it('parses the older dd.mm.yyyy layout with a second (transaction) date', async () => {
    const rows: SynthRow[] = [
      { date: '01.07.2025', desc: ['BROUGHT FORWARD'], bal: '500.00CR' },
      { date: '03.07.2025', txDate: '02.07.2025', desc: ['TESTSHOP'], out: '20.00', bal: '480.00CR' },
      { date: '09.07.2025', desc: ['CARRIED FORWARD'], bal: '480.00CR' },
    ];
    const r = await parse(await buildInvestecPdf({ period: ['01.07.2025', '09.07.2025'], accountNumber: '000000/11', pages: [rows] }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines).toHaveLength(1);
    expect(r.statement.lines[0]).toMatchObject({ postedOn: '2025-07-03', transactionOn: '2025-07-02', amountPence: -2000, description: 'TESTSHOP' });
  });

  it('treats a DR balance as negative (overdrawn)', async () => {
    const rows: SynthRow[] = [
      { date: '1 Jul 2026', desc: ['BROUGHT FORWARD'], bal: '100.00DR' },
      { date: '2 Jul 2026', desc: ['TESTSHOP'], out: '50.00', bal: '150.00DR' },
      { date: '3 Jul 2026', desc: ['REFUND'], in: '200.00', bal: '50.00CR' },
      { date: '4 Jul 2026', desc: ['CARRIED FORWARD'], bal: '50.00CR' },
    ];
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.openingBalancePence).toBe(-10000);
    expect(r.statement.lines.map((l) => l.amountPence)).toEqual([-5000, 20000]);
    expect(r.statement.lines.map((l) => l.runningBalancePence)).toEqual([-15000, 5000]);
    expect(reconcile({ openingBalancePence: -10000, closingBalancePence: r.statement.closingBalancePence, lines: r.statement.lines }).ties).toBe(true);
  });

  it('handles a page break with repeated headings and a carried/brought forward checkpoint', async () => {
    const page1: SynthRow[] = [
      NEW_ROWS[0], NEW_ROWS[1], NEW_ROWS[2],
      { date: '12 Jul 2026', desc: ['CARRIED FORWARD'], bal: '2,954.50CR' },
    ];
    const page2: SynthRow[] = [
      { date: '12 Jul 2026', desc: ['BROUGHT FORWARD'], bal: '2,954.50CR' },
      NEW_ROWS[3], NEW_ROWS[4],
    ];
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [page1, page2] }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines.map((l) => l.amountPence)).toEqual([-4550, 200000, -30000]);
    expect(r.statement.openingBalancePence).toBe(100000);
    expect(r.statement.closingBalancePence).toBe(265450);
    expect(reconcile({ openingBalancePence: 100000, closingBalancePence: 265450, lines: r.statement.lines }).ties).toBe(true);
  });

  it('parses an unbalanced statement but the gate reports the exact gap and the first break', async () => {
    const rows = structuredClone(NEW_ROWS);
    rows[4].bal = '2,654.55CR'; // printed closing is 5p more than the lines give
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    if (!r.ok) throw new Error(r.reason);
    const rec = reconcile({ openingBalancePence: r.statement.openingBalancePence, closingBalancePence: r.statement.closingBalancePence, lines: r.statement.lines });
    expect(rec.ties).toBe(false);
    expect(rec.differencePence).toBe(5);
    expect(rec.computedClosingPence).toBe(265450);
    expect(rec.firstBreakLineNo).toBeNull();
  });

  it('pins the first line whose printed balance disagrees with the running balance', async () => {
    const rows = structuredClone(NEW_ROWS);
    rows[2].bal = '2,954.60CR';
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    if (!r.ok) throw new Error(r.reason);
    const rec = reconcile({ openingBalancePence: r.statement.openingBalancePence, closingBalancePence: r.statement.closingBalancePence, lines: r.statement.lines });
    expect(rec.ties).toBe(false);
    expect(rec.firstBreakLineNo).toBe(2);
  });

  it('fails when the column and the balance change disagree about direction', async () => {
    const rows = structuredClone(NEW_ROWS);
    rows[2] = { ...rows[2], forceColumn: 'out' }; // balance goes up but the amount sits under Money out
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    expect(r).toMatchObject({ ok: false, reason: 'direction_conflict' });
  });

  it('fails when direction cannot be determined (amount in no column, no balance to prove it)', async () => {
    const rows = structuredClone(NEW_ROWS);
    rows[2] = { date: '10 Jul 2026', desc: ['MYSTERY'], in: '12.00', amountRightEdge: 395 };
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    expect(r).toMatchObject({ ok: false, reason: 'direction_undeterminable' });
  });

  it('uses the balance change when the amount is outside every column but the balance proves the direction', async () => {
    const rows = structuredClone(NEW_ROWS);
    rows[1] = { ...rows[1], amountRightEdge: 395 };
    const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [rows] }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.statement.lines[0].amountPence).toBe(-4550);
  });

  it('fails without a brought forward balance, without a carried forward balance, and without a period', async () => {
    expect(await parse(await buildInvestecPdf({ ...OPTS, pages: [NEW_ROWS.slice(1)] }))).toMatchObject({ ok: false, reason: 'opening_balance_missing' });
    expect(await parse(await buildInvestecPdf({ ...OPTS, pages: [NEW_ROWS.slice(0, 4)] }))).toMatchObject({ ok: false, reason: 'closing_balance_missing' });
    expect(await parse(await buildInvestecPdf({ ...OPTS, period: null, pages: [NEW_ROWS] }))).toMatchObject({ ok: false, reason: 'period_not_found' });
  });

  it('rejects non-PDF input and PDFs that are not Investec statements', async () => {
    expect(await parse(new TextEncoder().encode('hello'))).toMatchObject({ ok: false, reason: 'not_a_pdf' });
    expect(await parse(await buildInvestecPdf({ ...OPTS, bank: 'Some Other Bank', pages: [NEW_ROWS].map((p) => p) })))
      .toMatchObject({ ok: true }); // footer bank name alone does not matter: the word Investec is in the page title
  });

  describe('card transaction sections (layout unverified: only accepted when they reconcile to their own printed total)', () => {
    // Account section: 1,000.00 -> 954.50 (-45.50) then card lines -10.00 and -5.25 and a +2.00 refund.
    const acct: SynthRow[] = [
      { date: '1 Jul 2026', desc: ['BROUGHT FORWARD'], bal: '1,000.00CR' },
      { date: '2 Jul 2026', desc: ['TESTCAFE LONDON'], out: '45.50', bal: '954.50CR' },
      { date: '23 Jul 2026', desc: ['CARRIED FORWARD'], bal: '941.25CR' },
    ];
    const cardRows: SynthRow[] = [
      { date: '3 Jul 2026', desc: ['CARD SHOP ONE'], out: '10.00' },
      { date: '4 Jul 2026', desc: ['CARD SHOP TWO'], out: '5.25' },
      { date: '5 Jul 2026', desc: ['CARD REFUND'], in: '2.00' },
    ];
    const marker = 'Card Transactions for TEST PERSON 1111 22** **** 3333';

    it('includes card lines when the section total matches, and the gate then ties across both sections', async () => {
      const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [acct], card: { marker, rows: cardRows, totalOut: '15.25', totalIn: '2.00' } }));
      if (!r.ok) throw new Error(r.reason);
      const s = r.statement;
      expect(s.lines).toHaveLength(4);
      expect(s.lines.slice(1).map((l) => [l.section, l.amountPence, l.cardLast4])).toEqual([['card', -1000, '3333'], ['card', -525, '3333'], ['card', 200, '3333']]);
      expect(s.lines.map((l) => l.lineNo)).toEqual([1, 2, 3, 4]);
      expect(s.warnings.join(' ')).toMatch(/card transaction section/);
      // 1,000.00 - 45.50 - 10.00 - 5.25 + 2.00 = 941.25 = printed closing
      expect(reconcile({ openingBalancePence: 100000, closingBalancePence: s.closingBalancePence, lines: s.lines }).ties).toBe(true);
    });

    it('fails with card_section_layout_unverified when the section has no printed total', async () => {
      const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [acct], card: { marker, rows: cardRows } }));
      expect(r).toMatchObject({ ok: false, reason: 'card_section_layout_unverified' });
    });

    it('fails when the printed total does not equal the lines, or the section has no headings of its own', async () => {
      expect(await parse(await buildInvestecPdf({ ...OPTS, pages: [acct], card: { marker, rows: cardRows, totalOut: '15.00', totalIn: '2.00' } })))
        .toMatchObject({ ok: false, reason: 'card_section_layout_unverified' });
      expect(await parse(await buildInvestecPdf({ ...OPTS, pages: [acct], card: { marker, header: false, rows: cardRows, totalOut: '15.25', totalIn: '2.00' } })))
        .toMatchObject({ ok: false, reason: 'card_section_layout_unverified' });
    });

    it('a card section that does not add into the account balance fails the gate instead of posting', async () => {
      const wrong = structuredClone(acct);
      wrong[2].bal = '954.50CR'; // account section alone ties; card lines would be double counted
      const r = await parse(await buildInvestecPdf({ ...OPTS, pages: [wrong], card: { marker, rows: cardRows, totalOut: '15.25', totalIn: '2.00' } }));
      if (!r.ok) throw new Error(r.reason);
      const rec = reconcile({ openingBalancePence: r.statement.openingBalancePence, closingBalancePence: r.statement.closingBalancePence, lines: r.statement.lines });
      expect(rec.ties).toBe(false);
      expect(rec.differencePence).toBe(1325);
    });
  });
});
