'use client';
import { useActionState, useState } from 'react';
import { Button } from '@/components/ui';
import { formatGBP, formatPenceInput } from '@/lib/money';
import { resetOverride, saveBudget, type BudgetEditState } from './actions';
import styles from './budget.module.css';

const idle: BudgetEditState = { status: 'idle', message: null };

/**
 * Budget amount with inline editing. In the cycle view the user chooses "this cycle only" (override) or
 * "every cycle" (year plan); in the year-plan table scope is fixed to the plan.
 */
export function BudgetCell({
  categoryId, name, budgetPence, source, cycleId, fixedScope,
}: {
  categoryId: string;
  name: string;
  budgetPence: number | null;
  source: 'cycle' | 'plan' | null;
  /** Cycle being viewed (omit in the year-plan table). */
  cycleId?: string;
  fixedScope?: 'plan';
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(
    async (prev: BudgetEditState, fd: FormData) => {
      const r = await saveBudget(prev, fd);
      if (r.status === 'saved') setEditing(false);
      return r;
    },
    idle,
  );
  const [resetState, resetAction, resetPending] = useActionState(resetOverride, idle);
  const id = `budget-${categoryId}-${cycleId ?? 'plan'}`;

  if (!editing) {
    return (
      <span className={styles.cell}>
        <span className={styles.amount}>
          {budgetPence === null ? <span className="muted">Not set</span> : formatGBP(budgetPence, { pence: budgetPence % 100 !== 0 })}
        </span>
        {source === 'cycle' ? <span className={styles.tag} title="This cycle has its own budget instead of the year plan">custom</span> : null}
        <button type="button" className={styles.link} onClick={() => setEditing(true)} aria-label={`Edit ${name} budget`}>Edit</button>
        {source === 'cycle' && cycleId ? (
          <form action={resetAction} className={styles.inline}>
            <input type="hidden" name="categoryId" value={categoryId} />
            <input type="hidden" name="cycleId" value={cycleId} />
            <button type="submit" className={styles.link} disabled={resetPending} aria-label={`Use the year plan for ${name}`}>Use plan</button>
          </form>
        ) : null}
        {state.status === 'saved' || resetState.status === 'saved' ? <span role="status" className="sr-only">Saved</span> : null}
        {resetState.status === 'error' ? <span role="alert" className={styles.error}>{resetState.message}</span> : null}
      </span>
    );
  }
  return (
    <form action={action} className={styles.editor}>
      <input type="hidden" name="categoryId" value={categoryId} />
      {cycleId ? <input type="hidden" name="cycleId" value={cycleId} /> : null}
      <label htmlFor={id} className="sr-only">{name} budget in pounds</label>
      <span className={styles.inputWrap}>
        <span aria-hidden="true">£</span>
        <input id={id} name="amount" inputMode="decimal" autoFocus defaultValue={budgetPence === null ? '' : formatPenceInput(budgetPence)} className={styles.input} aria-invalid={state.status === 'error' ? true : undefined} />
      </span>
      {fixedScope === 'plan' || !cycleId ? (
        <input type="hidden" name="scope" value="plan" />
      ) : (
        <fieldset className={styles.scope}>
          <legend className="sr-only">Applies to</legend>
          <label><input type="radio" name="scope" value="cycle" defaultChecked /> This cycle only</label>
          <label><input type="radio" name="scope" value="plan" /> Every cycle</label>
        </fieldset>
      )}
      <span className={styles.editorActions}>
        <Button type="submit" disabled={pending}>{pending ? 'Saving...' : 'Save'}</Button>
        <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
      </span>
      {state.status === 'error' ? <span role="alert" className={styles.error}>{state.message}</span> : null}
    </form>
  );
}
