import type { AdapterInput, StatementAdapter } from './adapter';
import { amexCsvAdapter } from './amex-csv';
import { amexPdfAdapter } from './amex-pdf';
import { investecPdfAdapter } from './investec';

export const ADAPTERS: readonly StatementAdapter[] = [investecPdfAdapter, amexCsvAdapter, amexPdfAdapter];

/** The adapter for an account's institution and the uploaded file, or null when none applies. */
export function adapterFor(institution: 'investec' | 'amex' | 'other', input: AdapterInput): StatementAdapter | null {
  if (institution === 'investec') return investecPdfAdapter.canParse(input) ? investecPdfAdapter : null;
  if (institution === 'amex') {
    if (amexCsvAdapter.canParse(input)) return amexCsvAdapter;
    if (amexPdfAdapter.canParse(input)) return amexPdfAdapter;
  }
  return null;
}
