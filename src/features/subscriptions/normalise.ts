/**
 * Conservative merchant normaliser for subscription grouping. It only strips payment-method prefixes, reference
 * numbers and punctuation; it never merges two different-looking names (no fuzzy matching, binding rule 2).
 * Two charges are "the same merchant" only if this returns the same key.
 */
const PREFIXES = [
  'card payment to', 'card payment', 'direct debit to', 'direct debit', 'standing order to', 'standing order',
  'recurring payment to', 'recurring payment', 'payment to', 'dd',
];

export function normaliseMerchant(raw: string | null | undefined): string {
  let s = (raw ?? '').toLowerCase();
  s = s.replace(/[*#]/g, ' ').replace(/[^a-z0-9+&' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of PREFIXES) {
      if (s.startsWith(`${p} `)) {
        s = s.slice(p.length + 1).trim();
        changed = true;
      }
    }
  }
  // Drop reference tokens: anything containing 3+ digits (e.g. "ref123456", "20261104").
  s = s
    .split(' ')
    .filter((t) => !/\d{3,}/.test(t))
    .join(' ')
    .trim();
  return s;
}
