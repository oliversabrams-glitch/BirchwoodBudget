'use client';
import { useState, useTransition } from 'react';
import { Badge } from '@/components/ui';
import type { Bucket } from '@/lib/types';
import { addCategoryAction, archiveCategoryAction, moveCategoryAction, updateCategoryAction, type ActionResult } from './actions';
import type { CategoryNode } from './categories-repo';
import styles from './categories.module.css';

export const BUCKET_LABELS: Record<Bucket, string> = {
  fixed: 'Fixed', non_monthly: 'Non-monthly', flexible: 'Flexible', income: 'Income', transfer: 'Transfer',
};
const BUCKETS = Object.keys(BUCKET_LABELS) as Bucket[];

export function CategoryTree({ tree }: { tree: CategoryNode[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | null>(null);
  const [addingSubTo, setAddingSubTo] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [subName, setSubName] = useState('');
  const [bucket, setBucket] = useState<Bucket>('flexible');

  const act = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setError(r.error);
      if (!r.error) after?.();
    });

  return (
    <div>
      <ul className={styles.list}>
        {tree.map((c, i) => (
          <li key={c.id} className={`${styles.cat} ${c.archived ? styles.archived : ''}`}>
            <div className={styles.catHead}>
              {editing === c.id ? (
                <EditRow
                  initialName={c.name}
                  initialBucket={c.bucket}
                  withBucket
                  disabled={pending}
                  onCancel={() => setEditing(null)}
                  onSave={(n, b) => act(() => updateCategoryAction(c.id, { name: n, bucket: b }), () => setEditing(null))}
                />
              ) : (
                <>
                  <span className={styles.catName}>{c.name}</span>
                  <Badge tone={c.bucket === 'income' ? 'green' : c.bucket === 'transfer' ? 'neutral' : 'blue'}>{BUCKET_LABELS[c.bucket]}</Badge>
                  {c.archived ? <Badge tone="amber">Archived</Badge> : null}
                  <div className={styles.actions}>
                    <button type="button" className={styles.mini} disabled={pending || i === 0} onClick={() => act(() => moveCategoryAction(c.id, 'up'))} aria-label={`Move ${c.name} up`}>Up</button>
                    <button type="button" className={styles.mini} disabled={pending || i === tree.length - 1} onClick={() => act(() => moveCategoryAction(c.id, 'down'))} aria-label={`Move ${c.name} down`}>Down</button>
                    <button type="button" className={styles.mini} disabled={pending} onClick={() => setEditing(c.id)}>Edit</button>
                    {!c.archived ? <button type="button" className={styles.mini} disabled={pending} onClick={() => { setAddingSubTo(addingSubTo === c.id ? null : c.id); setSubName(''); }}>Add sub-category</button> : null}
                    <button type="button" className={styles.mini} disabled={pending} onClick={() => act(() => archiveCategoryAction(c.id, !c.archived))}>{c.archived ? 'Restore' : 'Archive'}</button>
                  </div>
                </>
              )}
            </div>
            {c.children.length > 0 || addingSubTo === c.id ? (
              <ul className={styles.subs}>
                {c.children.map((s, j) => (
                  <li key={s.id} className={`${styles.sub} ${s.archived ? styles.archived : ''}`}>
                    {editing === s.id ? (
                      <EditRow initialName={s.name} initialBucket={s.bucket} disabled={pending} onCancel={() => setEditing(null)}
                        onSave={(n) => act(() => updateCategoryAction(s.id, { name: n }), () => setEditing(null))} />
                    ) : (
                      <>
                        <span className={styles.catName}>{s.name}</span>
                        {s.archived ? <Badge tone="amber">Archived</Badge> : null}
                        <div className={styles.actions}>
                          <button type="button" className={styles.mini} disabled={pending || j === 0} onClick={() => act(() => moveCategoryAction(s.id, 'up'))} aria-label={`Move ${s.name} up`}>Up</button>
                          <button type="button" className={styles.mini} disabled={pending || j === c.children.length - 1} onClick={() => act(() => moveCategoryAction(s.id, 'down'))} aria-label={`Move ${s.name} down`}>Down</button>
                          <button type="button" className={styles.mini} disabled={pending} onClick={() => setEditing(s.id)}>Edit</button>
                          <button type="button" className={styles.mini} disabled={pending} onClick={() => act(() => archiveCategoryAction(s.id, !s.archived))}>{s.archived ? 'Restore' : 'Archive'}</button>
                        </div>
                      </>
                    )}
                  </li>
                ))}
                {addingSubTo === c.id ? (
                  <li>
                    <form className={styles.form} style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); act(() => addCategoryAction({ name: subName, parentId: c.id }), () => { setSubName(''); setAddingSubTo(null); }); }}>
                      <div className={styles.field}>
                        <label htmlFor={`sub-${c.id}`}>New sub-category of {c.name}</label>
                        <input id={`sub-${c.id}`} className={styles.input} value={subName} onChange={(e) => setSubName(e.target.value)} required />
                      </div>
                      <button type="submit" className={styles.mini} disabled={pending}>Add</button>
                    </form>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      <form className={styles.form} onSubmit={(e) => { e.preventDefault(); act(() => addCategoryAction({ name, bucket }), () => setName('')); }}>
        <div className={styles.field}>
          <label htmlFor="new-cat">New category</label>
          <input id="new-cat" className={styles.input} value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className={styles.field}>
          <label htmlFor="new-bucket">Bucket</label>
          <select id="new-bucket" className={styles.input} value={bucket} onChange={(e) => setBucket(e.target.value as Bucket)}>
            {BUCKETS.map((b) => <option key={b} value={b}>{BUCKET_LABELS[b]}</option>)}
          </select>
        </div>
        <button type="submit" className={styles.mini} disabled={pending}>Add category</button>
      </form>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </div>
  );
}

function EditRow({
  initialName, initialBucket, withBucket, disabled, onSave, onCancel,
}: {
  initialName: string; initialBucket: Bucket; withBucket?: boolean; disabled: boolean;
  onSave: (name: string, bucket: Bucket) => void; onCancel: () => void;
}) {
  const [n, setN] = useState(initialName);
  const [b, setB] = useState<Bucket>(initialBucket);
  return (
    <form className={styles.form} style={{ marginTop: 0, width: '100%' }} onSubmit={(e) => { e.preventDefault(); onSave(n, b); }}>
      <div className={styles.field}>
        <label htmlFor={`en-${initialName}`}>Name</label>
        <input id={`en-${initialName}`} className={styles.input} value={n} onChange={(e) => setN(e.target.value)} required />
      </div>
      {withBucket ? (
        <div className={styles.field}>
          <label htmlFor={`eb-${initialName}`}>Bucket</label>
          <select id={`eb-${initialName}`} className={styles.input} value={b} onChange={(e) => setB(e.target.value as Bucket)}>
            {BUCKETS.map((x) => <option key={x} value={x}>{BUCKET_LABELS[x]}</option>)}
          </select>
        </div>
      ) : null}
      <button type="submit" className={styles.mini} disabled={disabled}>Save</button>
      <button type="button" className={styles.mini} onClick={onCancel}>Cancel</button>
    </form>
  );
}
