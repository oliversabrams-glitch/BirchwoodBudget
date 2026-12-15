import type { Db } from '@/lib/db/types';
import type { IsoDate } from '@/lib/types';
import type { Pence } from '@/lib/money';
import { camelRows } from './map';

export interface TransactionFilter {
  accountIds?: string[];
  categoryIds?: string[];
  subcategoryIds?: string[];
  /** Case-insensitive substring of the merchant OR the raw description. */
  merchantContains?: string;
  /** Inclusive, by posted date. */
  from?: IsoDate;
  to?: IsoDate;
  /** Matches transactions carrying ANY of these tags. */
  tagIds?: string[];
  /** Default 'posted'. Staged rows are not part of the ledger (binding rule 3). */
  status?: 'posted' | 'staged' | 'any';
  limit?: number;
  offset?: number;
}

export interface TransactionRow {
  id: string;
  statementId: string;
  accountId: string;
  accountName: string;
  accountMaskLast4: string | null;
  postedOn: IsoDate;
  transactionOn: IsoDate | null;
  rawDescription: string;
  merchant: string | null;
  /** Signed pence: negative = money out. */
  amountPence: Pence;
  categoryId: string | null;
  categoryName: string | null;
  subcategoryId: string | null;
  subcategoryName: string | null;
  isTransfer: boolean;
  transferPairId: string | null;
  status: 'staged' | 'posted';
  note: string | null;
  tagIds: string[];
}

export interface TransactionList {
  rows: TransactionRow[];
  /** Sum of amount_pence over ALL rows matching the filter (not just this page), computed in SQL. */
  totalPence: Pence;
  /** Count of ALL rows matching the filter. */
  count: number;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Builds the shared WHERE clause + params for a filter (the list and the total use the same one). */
export function buildTransactionWhere(filter: TransactionFilter, startIndex = 1): { where: string; params: unknown[] } {
  const params: unknown[] = [];
  const conds: string[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${startIndex + params.length - 1}`;
  };
  const status = filter.status ?? 'posted';
  if (status !== 'any') conds.push(`t.status = ${add(status)}`);
  if (filter.accountIds?.length) conds.push(`t.account_id = any(${add(filter.accountIds)}::uuid[])`);
  if (filter.categoryIds?.length) conds.push(`t.category_id = any(${add(filter.categoryIds)}::uuid[])`);
  if (filter.subcategoryIds?.length) conds.push(`t.subcategory_id = any(${add(filter.subcategoryIds)}::uuid[])`);
  if (filter.merchantContains?.trim()) {
    const p = add(`%${escapeLike(filter.merchantContains.trim())}%`);
    conds.push(`(t.merchant ilike ${p} or t.raw_description ilike ${p})`);
  }
  if (filter.from) conds.push(`t.posted_on >= ${add(filter.from)}::date`);
  if (filter.to) conds.push(`t.posted_on <= ${add(filter.to)}::date`);
  if (filter.tagIds?.length) {
    conds.push(
      `exists (select 1 from transaction_tags tt where tt.transaction_id = t.id and tt.tag_id = any(${add(filter.tagIds)}::uuid[]))`,
    );
  }
  return { where: conds.length ? `where ${conds.join(' and ')}` : '', params };
}

export async function listTransactions(db: Db, filter: TransactionFilter = {}): Promise<TransactionList> {
  const { where, params } = buildTransactionWhere(filter);
  const totals = await db.one<{ total: number; n: number }>(
    `select coalesce(sum(t.amount_pence), 0)::bigint as total, count(*)::bigint as n from transactions t ${where}`,
    params,
  );
  const page: string[] = [];
  const pageParams = [...params];
  if (filter.limit !== undefined) {
    pageParams.push(filter.limit);
    page.push(`limit $${pageParams.length}`);
  }
  if (filter.offset !== undefined) {
    pageParams.push(filter.offset);
    page.push(`offset $${pageParams.length}`);
  }
  const rows = await db.query(
    `select t.id, t.statement_id, t.account_id, a.name as account_name, a.mask_last4 as account_mask_last4,
            t.posted_on, t.transaction_on, t.raw_description, t.merchant, t.amount_pence,
            t.category_id, c.name as category_name, t.subcategory_id, sc.name as subcategory_name,
            t.is_transfer, t.transfer_pair_id, t.status, t.note,
            coalesce((select array_agg(tt.tag_id order by tt.tag_id) from transaction_tags tt where tt.transaction_id = t.id), '{}') as tag_ids
       from transactions t
       join accounts a on a.id = t.account_id
       left join categories c on c.id = t.category_id
       left join categories sc on sc.id = t.subcategory_id
       ${where}
      order by t.posted_on desc, t.source_line_no nulls last, t.id
      ${page.join(' ')}`,
    pageParams,
  );
  return { rows: camelRows<TransactionRow>(rows), totalPence: Number(totals.total), count: Number(totals.n) };
}
