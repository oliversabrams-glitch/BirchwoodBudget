'use client';
import styles from './Tabs.module.css';

export interface TabOption<V extends string = string> {
  value: V;
  label: string;
}

/** Segmented toggle (e.g. Budget: Cycle / Year). Controlled. */
export function Tabs<V extends string>({
  options, value, onChange, label,
}: {
  options: TabOption<V>[];
  value: V;
  onChange: (value: V) => void;
  label: string;
}) {
  return (
    <div className={styles.tabs} role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value} type="button" role="tab" aria-selected={o.value === value}
          className={`${styles.tab} ${o.value === value ? styles.active : ''}`} onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const Toggle = Tabs;
