/** CSV export of the Query result. Pure formatting; amounts are pence-exact pounds strings (no floats). */
import type { Pence } from '@/lib/money';
import { assertPence } from '@/lib/money';
import type { TransactionRow } from '@/lib/data/transactions';

/** `-1230` -> `-12.30`, `0` -> `0.00`, `5` -> `0.05`. Integer maths only; no currency symbol or grouping. */
export function penceToPoundsString(p: Pence): string {
  assertPence(p);
  const abs = Math.abs(p);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return p < 0 ? `-${s}` : s;
}

/**
 * Quotes a field when needed. A text field that starts with = + - @ (or tab/CR) would be run as a formula by
 * spreadsheet software, so it is prefixed with an apostrophe first.
 */
export function csvField(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const CSV_HEADER = ['Date', 'Description', 'Merchant', 'Account', 'Category', 'Sub-category', 'Tags', 'Status', 'Amount (GBP)'];

export function transactionsToCsv(rows: TransactionRow[], tagNames: Map<string, string>): string {
  const lines = [CSV_HEADER.map(csvField).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.postedOn,
        csvField(r.rawDescription),
        csvField(r.merchant ?? ''),
        csvField(r.accountMaskLast4 ? `${r.accountName} ••${r.accountMaskLast4}` : r.accountName),
        csvField(r.categoryName ?? 'Uncategorised'),
        csvField(r.subcategoryName ?? ''),
        csvField(r.tagIds.map((id) => tagNames.get(id) ?? 'Unknown tag').join('; ')),
        r.status,
        penceToPoundsString(r.amountPence), // amounts are never passed through csvField: a leading '-' is a number, not a formula
      ].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
