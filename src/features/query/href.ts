/**
 * Deep links into the Query screen. Other lanes use `queryHref` for evidence links.
 * Params (exactly): `tx` (comma-separated ids: show exactly those rows), `category`, `subcategory`, `account`, `tag`,
 * `merchant` (contains), `from` / `to` (YYYY-MM-DD, inclusive), `cycle` (YYYY-MM, expands to that cycle's dates),
 * and `page` (1-based).
 */
export interface QueryParams {
  tx?: string[];
  category?: string;
  subcategory?: string;
  account?: string;
  tag?: string;
  merchant?: string;
  from?: string;
  to?: string;
  cycle?: string;
  page?: number;
}

const enc = encodeURIComponent;

/** Query string (no leading `?`) for the given params; empty values are left out. Order is stable. */
export function queryString(p: QueryParams): string {
  const parts: string[] = [];
  const tx = (p.tx ?? []).filter((t) => t !== '');
  if (tx.length) parts.push(`tx=${tx.map(enc).join(',')}`); // the comma is the documented separator, so it stays literal
  for (const key of ['category', 'subcategory', 'account', 'tag', 'merchant', 'from', 'to', 'cycle'] as const) {
    const v = p[key];
    if (v !== undefined && v !== '') parts.push(`${key}=${enc(v)}`);
  }
  if (p.page !== undefined && p.page > 1) parts.push(`page=${p.page}`);
  return parts.join('&');
}

export function queryHref(p: QueryParams = {}): string {
  const qs = queryString(p);
  return qs ? `/query?${qs}` : '/query';
}
