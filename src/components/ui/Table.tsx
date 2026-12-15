import type { ReactNode } from 'react';
import styles from './Table.module.css';

/**
 * Table inside a horizontal-scroll container so wide tables never overflow the page on a phone.
 * Provide <thead>/<tbody>/<tfoot> as children; use <th scope="row"> for row headers.
 */
export function Table({ children, minWidth = 520, caption }: { children: ReactNode; minWidth?: number; caption?: string }) {
  return (
    <div className={styles.scroll} tabIndex={0} role="region" aria-label={caption ?? 'Table'}>
      <table className={styles.table} style={{ minWidth }}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}
