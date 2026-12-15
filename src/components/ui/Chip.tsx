'use client';
import styles from './Chip.module.css';

export function Chip({ label, selected = false, onClick }: { label: string; selected?: boolean; onClick?: () => void }) {
  return (
    <button type="button" className={`${styles.chip} ${selected ? styles.selected : ''}`} aria-pressed={selected} onClick={onClick}>
      {label}
    </button>
  );
}

export interface ChipOption<V extends string = string> {
  value: V;
  label: string;
}

/** Single-select group of chips (filters). */
export function ChipGroup<V extends string>({
  options, value, onChange, label,
}: {
  options: ChipOption<V>[];
  value: V;
  onChange: (value: V) => void;
  label: string;
}) {
  return (
    <div className={styles.group} role="group" aria-label={label}>
      {options.map((o) => (
        <Chip key={o.value} label={o.label} selected={o.value === value} onClick={() => onChange(o.value)} />
      ))}
    </div>
  );
}
