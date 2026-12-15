import { tokens } from '@/styles/tokens';
import styles from './ProgressBar.module.css';

/** `value` and `max` in the same unit (pence). Display only: width is clamped to 0-100%. */
export function ProgressBar({ value, max, color = tokens.primary, label }: { value: number; max: number; color?: string; label?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  return (
    <div className={styles.bar} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
      <div className={styles.fill} style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}
