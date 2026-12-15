/**
 * Parses the Query screen's URL params into a ledger filter. Pure, so it is tested without a database.
 * Nothing is guessed: a value that cannot be understood is dropped and reported in `problems`, never half-applied.
 */
import { cycleById, parseIso } from '@/lib/cycles';
import type { TransactionFilter } from '@/lib/data/transactions';
import { queryString, type QueryParams } from './href';

export const PAGE_SIZE = 50;

export type RawParams = Record<string, string | string[] | undefined>;

export interface ParsedQuery {
  /** The understood params (what the URL says, normalised). */
  params: QueryParams;
  filter: TransactionFilter;
  /** Set when `?tx=` is present: exactly those rows, every other filter ignored. */
  txIds: string[] | null;
  page: number;
  problems: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

function validDate(v: string | undefined, name: string, problems: string[]): string | undefined {
  if (v === undefined) return undefined;
  try {
    parseIso(v);
    return v;
  } catch {
    problems.push(`Ignored ${name}: "${v}" is not a date (use YYYY-MM-DD).`);
    return undefined;
  }
}

function validId(v: string | undefined, name: string, problems: string[]): string | undefined {
  if (v === undefined) return undefined;
  if (UUID.test(v)) return v.toLowerCase();
  problems.push(`Ignored ${name}: "${v}" is not a valid id.`);
  return undefined;
}

export function parseQueryParams(raw: RawParams, startDay: number): ParsedQuery {
  const problems: string[] = [];
  const page = (() => {
    const p = first(raw.page);
    if (p === undefined) return 1;
    return /^[1-9]\d{0,5}$/.test(p) ? Number(p) : 1;
  })();

  const txRaw = first(raw.tx);
  if (txRaw !== undefined) {
    const parts = txRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const ids = parts.filter((s) => UUID.test(s)).map((s) => s.toLowerCase());
    for (const bad of parts.filter((s) => !UUID.test(s))) problems.push(`Ignored transaction id "${bad}": not a valid id.`);
    if (ids.length > 0) {
      const unique = [...new Set(ids)];
      return { params: { tx: unique, page }, filter: { status: 'any' }, txIds: unique, page, problems };
    }
    problems.push('No valid transaction ids in the link, so no rows are selected.');
    return { params: { tx: [] }, filter: { status: 'any' }, txIds: [], page, problems };
  }

  const category = validId(first(raw.category), 'category', problems);
  const subcategory = validId(first(raw.subcategory), 'sub-category', problems);
  const account = validId(first(raw.account), 'account', problems);
  const tag = validId(first(raw.tag), 'tag', problems);
  const merchant = first(raw.merchant);
  let from = validDate(first(raw.from), 'from date', problems);
  let to = validDate(first(raw.to), 'to date', problems);
  let cycle: string | undefined;
  const cycleRaw = first(raw.cycle);
  if (cycleRaw !== undefined) {
    try {
      const c = cycleById(cycleRaw, startDay);
      cycle = c.id;
      // Explicit from/to win over the cycle's own dates.
      from ??= c.start;
      to ??= c.end;
    } catch {
      problems.push(`Ignored cycle: "${cycleRaw}" is not a cycle (use YYYY-MM).`);
    }
  }
  if (from && to && from > to) {
    problems.push(`The from date (${from}) is after the to date (${to}), so nothing can match.`);
  }

  const filter: TransactionFilter = {
    accountIds: account ? [account] : undefined,
    categoryIds: category ? [category] : undefined,
    subcategoryIds: subcategory ? [subcategory] : undefined,
    tagIds: tag ? [tag] : undefined,
    merchantContains: merchant,
    from, to,
  };
  const params: QueryParams = { category, subcategory, account, tag, merchant, from, to, cycle, page };
  return { params, filter, txIds: null, page, problems };
}

/** The same filter as a URL query string (used by the CSV link; no page). */
export function filterQueryString(p: ParsedQuery): string {
  return queryString({ ...p.params, page: undefined });
}
