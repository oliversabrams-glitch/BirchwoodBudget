import {
  buildTransactionWhere, listTransactions, type TransactionFilter, type TransactionList, type TransactionRow,
} from '@/lib/data/transactions';
import { camelRows } from '@/lib/data/map';
import type { Db } from '@/lib/db/types';

export interface Tag {
  id: string;
  name: string;
}

export async function listTags(db: Db): Promise<Tag[]> {
  return db.query<Tag>('select id, name from tags order by name');
}

export interface QuerySpec {
  filter: TransactionFilter;
  /** When set: exactly these rows (the filter's other fields are ignored). */
  txIds: string[] | null;
  limit?: number;
  offset?: number;
}

/**
 * The Query screen's ledger read. Without ids it is `listTransactions` (total and count computed in SQL over every
 * matching row). With ids it is the same select restricted to those rows, so `?tx=` shows exactly them.
 */
export async function runQuery(db: Db, spec: QuerySpec): Promise<TransactionList> {
  if (spec.txIds === null) return listTransactions(db, { ...spec.filter, limit: spec.limit, offset: spec.offset });
  if (spec.txIds.length === 0) return { rows: [], totalPence: 0, count: 0 };
  const { where, params } = buildTransactionWhere({ status: 'any' });
  params.push(spec.txIds);
  const idCond = `t.id = any($${params.length}::uuid[])`;
  const w = where ? `${where} and ${idCond}` : `where ${idCond}`;
  const totals = await db.one<{ total: number; n: number }>(
    `select coalesce(sum(t.amount_pence), 0)::bigint as total, count(*)::bigint as n from transactions t ${w}`,
    params,
  );
  const pageParams = [...params];
  const page: string[] = [];
  if (spec.limit !== undefined) { pageParams.push(spec.limit); page.push(`limit $${pageParams.length}`); }
  if (spec.offset !== undefined) { pageParams.push(spec.offset); page.push(`offset $${pageParams.length}`); }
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
       ${w}
      order by t.posted_on desc, t.source_line_no nulls last, t.id
      ${page.join(' ')}`,
    pageParams,
  );
  return { rows: camelRows<TransactionRow>(rows), totalPence: Number(totals.total), count: Number(totals.n) };
}
