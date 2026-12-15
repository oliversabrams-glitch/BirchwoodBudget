import type { ReactNode } from 'react';
import styles from './EmptyState.module.css';

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <p className={styles.title}>{title}</p>
      {children ? <p className="muted">{children}</p> : null}
      {action}
    </div>
  );
}
