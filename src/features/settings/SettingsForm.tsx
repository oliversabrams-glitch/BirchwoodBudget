'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui';
import { saveSettings, type SettingsFormState } from './actions';
import styles from './settings.module.css';

export interface SettingField {
  key: string;
  label: string;
  help: string;
  kind: 'int' | 'string' | 'boolean' | 'pence';
  /** Initial value as a form string ('on' for a checked checkbox). */
  initial: string;
  min?: number;
  max?: number;
}

export function SettingsForm({ fields }: { fields: SettingField[] }) {
  const [state, action, pending] = useActionState<SettingsFormState, FormData>(saveSettings, {
    status: 'idle', message: null, errors: {}, values: null,
  });
  return (
    <form action={action} className={styles.form} noValidate>
      {fields.map((f) => {
        const err = (state.errors as Record<string, string | undefined>)[f.key];
        const shown = state.values?.[f.key as keyof typeof state.values] ?? f.initial;
        const id = `setting-${f.key}`;
        return (
          <div key={f.key} className={styles.field}>
            <label htmlFor={id} className={styles.label}>{f.label}</label>
            {f.kind === 'boolean' ? (
              <input id={id} name={f.key} type="checkbox" defaultChecked={shown === 'on'} className={styles.check} aria-describedby={`${id}-help`} />
            ) : (
              <span className={styles.inputWrap}>
                {f.kind === 'pence' ? <span aria-hidden="true" className={styles.prefix}>£</span> : null}
                <input
                  id={id} name={f.key} defaultValue={shown} className={styles.input} aria-invalid={err ? true : undefined}
                  aria-describedby={`${id}-help${err ? ` ${id}-err` : ''}`}
                  type={f.kind === 'int' ? 'number' : 'text'} inputMode={f.kind === 'pence' ? 'decimal' : f.kind === 'int' ? 'numeric' : undefined}
                  min={f.min} max={f.max} step={f.kind === 'int' ? 1 : undefined} maxLength={f.kind === 'string' ? 40 : undefined}
                />
              </span>
            )}
            <span id={`${id}-help`} className="muted">{f.help}</span>
            {err ? <span id={`${id}-err`} role="alert" className={styles.error}>{err}</span> : null}
          </div>
        );
      })}
      <div className={styles.actions}>
        <Button type="submit" disabled={pending}>{pending ? 'Saving...' : 'Save settings'}</Button>
        {state.message ? (
          <span role="status" className={state.status === 'error' ? styles.error : styles.saved}>{state.message}</span>
        ) : null}
      </div>
    </form>
  );
}
