'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Badge, Money, Table } from '@/components/ui';
import { formatDate } from '@/lib/format';
import type { TransactionRow } from '@/lib/data/transactions';
import { recategorise } from './actions';
import styles from './query.module.css';

export interface CategoryOption {
  id: string;
  name: string;
  children: { id: string; name: string }[];
}

function CategoryCell({ row, tree }: { row: TransactionRow; tree: CategoryOption[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [cat, setCat] = useState(row.categoryId ?? '');
  const [sub, setSub] = useState(row.subcategoryId ?? '');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const subs = tree.find((c) => c.id === cat)?.children ?? [];

  const save = () => {
    if (!cat) { setMessage('Pick a category.'); return; }
    start(async () => {
      const res = await recategorise(row.id, cat, sub || null);
      setMessage(res.message);
      if (res.ok) { setEditing(false); router.refresh(); }
    });
  };

  if (!editing) {
    return (
      <div className={styles.catCell}>
        <span>
          {row.categoryName ?? <span className="muted">Uncategorised</span>}
          {row.subcategoryName ? <span className="muted"> › {row.subcategoryName}</span> : null}
        </span>
        {row.isTransfer ? <Badge tone="neutral">Transfer</Badge> : null}
        <button type="button" className={styles.link} onClick={() => { setEditing(true); setMessage(null); }}>Change</button>
        {message ? <span className="muted" role="status">{message}</span> : null}
      </div>
    );
  }
  return (
    <div className={styles.editor}>
      <label className="sr-only" htmlFor={`cat-${row.id}`}>Category</label>
      <select id={`cat-${row.id}`} className={styles.select} value={cat} onChange={(e) => { setCat(e.target.value); setSub(''); }}>
        <option value="">Choose a category</option>
        {tree.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <label className="sr-only" htmlFor={`sub-${row.id}`}>Sub-category</label>
      <select id={`sub-${row.id}`} className={styles.select} value={sub} onChange={(e) => setSub(e.target.value)} disabled={subs.length === 0}>
        <option value="">No sub-category</option>
        {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <div className={styles.editorButtons}>
        <button type="button" className={styles.smallButton} onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        <button type="button" className={styles.link} onClick={() => setEditing(false)} disabled={pending}>Cancel</button>
      </div>
      {message ? <span className={styles.error} role="alert">{message}</span> : null}
    </div>
  );
}

export function TransactionTable({
  rows, tree, tagNames,
}: { rows: TransactionRow[]; tree: CategoryOption[]; tagNames: Record<string, string> }) {
  return (
    <Table minWidth={760} caption="Transactions">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Description</th>
          <th scope="col" data-num>Amount</th>
          <th scope="col">Account</th>
          <th scope="col">Category</th>
          <th scope="col">Tags</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={styles.nowrap}>{formatDate(r.postedOn)}</td>
            <th scope="row">
              <span>{r.merchant ?? r.rawDescription}</span>
              {r.merchant ? <span className={`muted ${styles.raw}`}>{r.rawDescription}</span> : null}
              {r.status === 'staged' ? <Badge tone="amber">Not posted</Badge> : null}
            </th>
            <td data-num className={styles.nowrap}><Money value={r.amountPence} /></td>
            <td className={styles.nowrap}>{r.accountName}{r.accountMaskLast4 ? ` ••${r.accountMaskLast4}` : ''}</td>
            <td><CategoryCell row={r} tree={tree} /></td>
            <td>{r.tagIds.map((id) => tagNames[id] ?? 'Unknown tag').join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
