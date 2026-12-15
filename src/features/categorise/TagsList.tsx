'use client';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/ui';
import { addTagAction, deleteTagAction, updateTagAction, type ActionResult } from './actions';
import type { Tag } from './tags';
import styles from './categories.module.css';

export function TagsList({ tags }: { tags: Tag[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [colour, setColour] = useState('#2f6fa8');
  const act = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setError(r.error);
      if (!r.error) after?.();
    });

  return (
    <div>
      {tags.length === 0 ? <EmptyState title="No tags yet">Add one below, then tag transactions from Query.</EmptyState> : null}
      {tags.map((t) => (
        <div key={t.id} className={styles.tagRow}>
          <span className={styles.swatch} style={{ background: t.colour ?? 'transparent' }} aria-hidden="true" />
          {editing === t.id ? (
            <form className={styles.form} style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); act(() => updateTagAction(t.id, { name, colour }), () => setEditing(null)); }}>
              <div className={styles.field}>
                <label htmlFor={`tn-${t.id}`}>Name</label>
                <input id={`tn-${t.id}`} className={styles.input} value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <input type="color" aria-label="Colour" value={colour} onChange={(e) => setColour(e.target.value)} />
              <button type="submit" className={styles.mini} disabled={pending}>Save</button>
              <button type="button" className={styles.mini} onClick={() => setEditing(null)}>Cancel</button>
            </form>
          ) : (
            <>
              <span className={styles.catName}>{t.name}</span>
              <span className="muted">{t.uses} transaction{t.uses === 1 ? '' : 's'}</span>
              <div className={styles.actions}>
                <button type="button" className={styles.mini} disabled={pending} onClick={() => { setEditing(t.id); setName(t.name); setColour(t.colour ?? '#2f6fa8'); }}>Edit</button>
                <button type="button" className={styles.mini} disabled={pending} onClick={() => act(() => deleteTagAction(t.id))}>Delete</button>
              </div>
            </>
          )}
        </div>
      ))}
      {editing === null ? (
        <form className={styles.form} onSubmit={(e) => { e.preventDefault(); act(() => addTagAction({ name, colour }), () => setName('')); }}>
          <div className={styles.field}>
            <label htmlFor="new-tag">New tag</label>
            <input id="new-tag" className={styles.input} value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <input type="color" aria-label="Colour" value={colour} onChange={(e) => setColour(e.target.value)} />
          <button type="submit" className={styles.mini} disabled={pending}>Add tag</button>
        </form>
      ) : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </div>
  );
}
