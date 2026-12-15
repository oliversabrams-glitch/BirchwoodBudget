'use client';
import styles from './StackedColumns.module.css';

export interface ColumnSegment {
  value: number;
  color: string;
  label: string;
}
export interface Column {
  id: string;
  /** Short label under the column, e.g. "Dec". */
  label: string;
  segments: ColumnSegment[];
  /** Spoken label, e.g. "Dec cycle, £6,180". Required: columns are buttons. */
  ariaLabel: string;
}

/**
 * Simple stacked column chart (12 cycles by default). Heights are proportional to `value` (any consistent unit,
 * normally pence) and are for display only. Optional dashed budget line. Columns are buttons when `onSelect` is given.
 */
export function StackedColumns({
  columns, budgetLine, selectedId, onSelect, height = 200, minWidth = 520,
}: {
  columns: Column[];
  budgetLine?: { value: number; label: string };
  selectedId?: string;
  onSelect?: (id: string) => void;
  height?: number;
  minWidth?: number;
}) {
  const labelH = 20;
  const plotH = height - labelH;
  const totals = columns.map((c) => c.segments.reduce((a, s) => a + s.value, 0));
  const max = Math.max(1, budgetLine?.value ?? 0, ...totals);
  const scale = plotH / max;
  return (
    <div className={styles.scroll}>
      <div className={styles.chart} style={{ height, minWidth }}>
        {budgetLine ? (
          <div className={styles.line} style={{ bottom: labelH + Math.round(budgetLine.value * scale) }} aria-hidden="true" title={budgetLine.label} />
        ) : null}
        {columns.map((c) => {
          const selected = c.id === selectedId;
          const body = (
            <>
              <span className={styles.stack} style={{ outlineColor: selected ? 'var(--text-body)' : 'transparent' }}>
                {c.segments.map((s, i) => (
                  <span key={i} className={styles.seg} style={{ height: Math.round(s.value * scale), background: s.color }} title={s.label} />
                ))}
              </span>
              <span className={styles.label} style={{ color: selected ? 'var(--text-body)' : 'var(--muted)', height: labelH }}>{c.label}</span>
            </>
          );
          return onSelect ? (
            <button key={c.id} type="button" className={styles.col} aria-label={c.ariaLabel} aria-pressed={selected} onClick={() => onSelect(c.id)}>
              {body}
            </button>
          ) : (
            <div key={c.id} className={styles.col} role="img" aria-label={c.ariaLabel}>{body}</div>
          );
        })}
      </div>
    </div>
  );
}
