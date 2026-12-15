'use client';
import { useState, useTransition } from 'react';
import { Badge, EmptyState, Table } from '@/components/ui';
import { addRuleAction, moveRuleAction, setRuleActiveAction, updateRuleAction, type ActionResult } from './actions';
import type { CategoryNode } from './categories-repo';
import type { MatchType, RuleField } from './matcher';
import type { RuleView } from './rules-repo';
import styles from './categories.module.css';

const MATCH_LABELS: Record<MatchType, string> = { contains: 'Contains', word: 'Whole word', regex: 'Regex', exact: 'Exact' };
const SOURCE_TONE = { seed: 'neutral', learned: 'green', agent: 'blue' } as const;

interface Draft { pattern: string; matchType: MatchType; field: RuleField; categoryId: string; subcategoryId: string }

export function RulesTable({ rules, tree }: { rules: RuleView[]; tree: CategoryNode[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | null>(null);
  const blank: Draft = { pattern: '', matchType: 'word', field: 'description', categoryId: tree[0]?.id ?? '', subcategoryId: '' };
  const [draft, setDraft] = useState<Draft>(blank);

  const act = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setError(r.error);
      if (!r.error) after?.();
    });

  const subsOf = (categoryId: string) => tree.find((c) => c.id === categoryId)?.children.filter((s) => !s.archived) ?? [];
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const startEdit = (r: RuleView) => {
    setEditing(r.id);
    setDraft({ pattern: r.pattern, matchType: r.matchType, field: r.field, categoryId: r.categoryId, subcategoryId: r.subcategoryId ?? '' });
  };
  const payload = () => ({ ...draft, subcategoryId: draft.subcategoryId || null });

  const form = (idPrefix: string, submitLabel: string, onSubmit: () => void, onCancel?: () => void) => (
    <form className={styles.form} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-pattern`}>Pattern</label>
        <input id={`${idPrefix}-pattern`} className={styles.input} value={draft.pattern} onChange={(e) => set({ pattern: e.target.value })} required />
      </div>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-field`}>Look in</label>
        <select id={`${idPrefix}-field`} className={styles.input} value={draft.field} onChange={(e) => set({ field: e.target.value as RuleField })}>
          <option value="description">Description</option>
          <option value="merchant">Merchant</option>
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-type`}>Match</label>
        <select id={`${idPrefix}-type`} className={styles.input} value={draft.matchType} onChange={(e) => set({ matchType: e.target.value as MatchType })}>
          {(Object.keys(MATCH_LABELS) as MatchType[]).map((m) => <option key={m} value={m}>{MATCH_LABELS[m]}</option>)}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-cat`}>Category</label>
        <select id={`${idPrefix}-cat`} className={styles.input} value={draft.categoryId} onChange={(e) => set({ categoryId: e.target.value, subcategoryId: '' })} required>
          {tree.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-sub`}>Sub-category</label>
        <select id={`${idPrefix}-sub`} className={styles.input} value={draft.subcategoryId} onChange={(e) => set({ subcategoryId: e.target.value })}>
          <option value="">None</option>
          {subsOf(draft.categoryId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <button type="submit" className={styles.mini} disabled={pending || !draft.categoryId}>{submitLabel}</button>
      {onCancel ? <button type="button" className={styles.mini} onClick={onCancel}>Cancel</button> : null}
    </form>
  );

  return (
    <div>
      {rules.length === 0 ? (
        <EmptyState title="No rules yet">Correct a transaction in the review queue and Birchwood learns a rule from it.</EmptyState>
      ) : (
        <Table minWidth={760} caption="Categorisation rules in the order they are tried">
          <thead>
            <tr><th>#</th><th>Pattern</th><th>In</th><th>Match</th><th>Goes to</th><th>Priority</th><th>Source</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={r.id} className={r.active ? '' : styles.off}>
                <td>{i + 1}</td>
                <td className={styles.pattern}>{r.pattern}</td>
                <td>{r.field === 'merchant' ? 'Merchant' : 'Description'}</td>
                <td>{MATCH_LABELS[r.matchType]}</td>
                <td>{r.categoryName}{r.subcategoryName ? ` > ${r.subcategoryName}` : ''}</td>
                <td data-num>{r.priority}</td>
                <td><Badge tone={SOURCE_TONE[r.source]}>{r.source}</Badge>{r.active ? null : <> <Badge tone="amber">Off</Badge></>}</td>
                <td>
                  <div className={styles.actions}>
                    <button type="button" className={styles.mini} disabled={pending || i === 0} onClick={() => act(() => moveRuleAction(r.id, 'up'))} aria-label={`Move rule ${r.pattern} earlier`}>Up</button>
                    <button type="button" className={styles.mini} disabled={pending || i === rules.length - 1} onClick={() => act(() => moveRuleAction(r.id, 'down'))} aria-label={`Move rule ${r.pattern} later`}>Down</button>
                    <button type="button" className={styles.mini} disabled={pending} onClick={() => startEdit(r)}>Edit</button>
                    <button type="button" className={styles.mini} disabled={pending} onClick={() => act(() => setRuleActiveAction(r.id, !r.active))}>{r.active ? 'Deactivate' : 'Activate'}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {editing ? (
        <div>
          <h3 className="h" style={{ fontSize: 15, marginTop: 14 }}>Edit rule</h3>
          {form('edit', 'Save rule', () => act(() => updateRuleAction(editing, payload()), () => { setEditing(null); setDraft(blank); }), () => { setEditing(null); setDraft(blank); })}
        </div>
      ) : (
        <div>
          <h3 className="h" style={{ fontSize: 15, marginTop: 14 }}>Add a rule</h3>
          {form('new', 'Add rule', () => act(() => addRuleAction(payload()), () => setDraft(blank)))}
        </div>
      )}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </div>
  );
}
