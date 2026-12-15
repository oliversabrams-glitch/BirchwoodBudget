import { fail, isPdf, type AdapterInput, type ParseResult, type StatementAdapter } from './adapter';

/**
 * Amex PDF fallback. No real Amex PDF has been seen, so its layout is unverified: this adapter refuses, it does not
 * guess (binding rule 2). Use the CSV export.
 */
export const amexPdfAdapter: StatementAdapter = {
  id: 'amex-pdf',
  sourceFormat: 'amex_pdf',
  canParse: (input: AdapterInput) => /\.pdf$/i.test(input.fileName) && isPdf(input.bytes),
  async parse(input: AdapterInput): Promise<ParseResult> {
    void input;
    return fail('amex_pdf_unverified', 'Amex PDF statements are not supported yet. Use the Amex CSV export.');
  },
};
