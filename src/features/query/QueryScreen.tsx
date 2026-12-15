import Link from 'next/link';
import { Card, EmptyState, Money, ScreenHeader } from '@/components/ui';
import { accountLabel, listAccounts } from '@/lib/data/accounts';
import { listCategoryTree } from '@/lib/data/categories';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getDb } from '@/lib/db';
import { queryHref, type QueryParams } from './href';
import { filterQueryString, PAGE_SIZE, parseQueryParams, type RawParams } from './params';
import { listTags, runQuery } from './repo';
import { TransactionTable } from './TransactionTable';
import styles from './query.module.css';

/** Query (spec screen 9): filter the ledger; the total follows the filter. Filters live in the URL. */
export default async function QueryScreen({ searchParams }: { searchParams: RawParams }) {
  const db = await getDb();
  const startDay = await getCycleStartDay(db);
  const parsed = parseQueryParams(searchParams, startDay);
  const [accounts, tree, tags, result] = await Promise.all([
    listAccounts(db),
    listCategoryTree(db),
    listTags(db),
    runQuery(db, { filter: parsed.filter, txIds: parsed.txIds, limit: PAGE_SIZE, offset: (parsed.page - 1) * PAGE_SIZE }),
  ]);
  const p = parsed.params;
  const txMode = parsed.txIds !== null;
  const pages = Math.max(1, Math.ceil(result.count / PAGE_SIZE));
  const page = Math.min(parsed.page, pages);
  const csvHref = `/api/query${filterQueryString(parsed) ? `?${filterQueryString(parsed)}` : ''}`;
  const withParams = (patch: Partial<QueryParams>) => queryHref({ ...p, cycle: undefined, from: p.from, to: p.to, ...patch, page: undefined });
  const selectedCategory = tree.find((c) => c.id === p.category);
  const subOptions = selectedCategory ? selectedCategory.children : tree.flatMap((c) => c.children);

  return (
    <div className="stack">
      <ScreenHeader title="Query" subtitle="Filter the ledger and the total follows." />
      <Card>
        <div className={styles.panel}>
          {parsed.problems.map((m) => <p key={m} className={styles.notice} role="status">{m}</p>)}
          {txMode ? (
            <p className={styles.info}>
              Showing {parsed.txIds!.length === 1 ? 'one specific transaction' : `${parsed.txIds!.length} specific transactions`} from a link.{' '}
              <Link href="/query">Clear and filter the whole ledger</Link>
            </p>
          ) : (
            <>
              <div className={styles.row}>
                <span className={styles.label}>Account</span>
                <Link className={`${styles.chip} ${!p.account ? styles.chipOn : ''}`} href={withParams({ account: undefined })}>All</Link>
                {accounts.map((a) => (
                  <Link key={a.id} className={`${styles.chip} ${p.account === a.id ? styles.chipOn : ''}`} href={withParams({ account: a.id })}>{accountLabel(a)}</Link>
                ))}
              </div>
              <div className={styles.row}>
                <span className={styles.label}>Category</span>
                <Link className={`${styles.chip} ${!p.category ? styles.chipOn : ''}`} href={withParams({ category: undefined, subcategory: undefined })}>All</Link>
                {tree.map((c) => (
                  <Link key={c.id} className={`${styles.chip} ${p.category === c.id ? styles.chipOn : ''}`} href={withParams({ category: c.id, subcategory: undefined })}>{c.name}</Link>
                ))}
              </div>
              <form method="get" action="/query" className={styles.form}>
                {p.account ? <input type="hidden" name="account" value={p.account} /> : null}
                {p.category ? <input type="hidden" name="category" value={p.category} /> : null}
                <label className={styles.field}>Sub-category
                  <select className={styles.select} name="subcategory" defaultValue={p.subcategory ?? ''}>
                    <option value="">Any</option>
                    {subOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
                <label className={styles.field}>Tag
                  <select className={styles.select} name="tag" defaultValue={p.tag ?? ''}>
                    <option value="">Any</option>
                    {tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                <label className={styles.field}>Merchant contains
                  <input className={styles.input} type="text" name="merchant" defaultValue={p.merchant ?? ''} />
                </label>
                <label className={styles.field}>From
                  <input className={styles.input} type="date" name="from" defaultValue={p.from ?? ''} />
                </label>
                <label className={styles.field}>To
                  <input className={styles.input} type="date" name="to" defaultValue={p.to ?? ''} />
                </label>
                <div className={styles.actions}>
                  <button type="submit" className={styles.button}>Apply</button>
                  <Link className={styles.ghost} href="/query">Clear</Link>
                </div>
              </form>
            </>
          )}
          <p className={styles.summary}>
            {result.count} transaction{result.count === 1 ? '' : 's'} · net total <Money value={result.totalPence} />
          </p>
          <p className="muted">Money out is negative. The total covers every matching row, not just this page.</p>
          {result.count === 0 ? (
            <EmptyState title="No transactions match">Try widening the dates or clearing a filter.</EmptyState>
          ) : (
            <TransactionTable
              rows={result.rows}
              tree={tree.map((c) => ({ id: c.id, name: c.name, children: c.children.map((s) => ({ id: s.id, name: s.name })) }))}
              tagNames={Object.fromEntries(tags.map((t) => [t.id, t.name]))}
            />
          )}
          <div className={styles.pager}>
            <span className="muted">Page {page} of {pages}</span>
            <span className={styles.actions}>
              {page > 1 ? <Link className={styles.ghost} href={queryHref({ ...p, page: page - 1 })}>Previous</Link> : null}
              {page < pages ? <Link className={styles.ghost} href={queryHref({ ...p, page: page + 1 })}>Next</Link> : null}
              <a className={styles.ghost} href={csvHref} download>Export CSV</a>
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}
