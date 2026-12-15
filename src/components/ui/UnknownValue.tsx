import styles from './UnknownValue.module.css';

/** A value that is not in the data. Shown as "Unknown" with a flag and a tooltip saying why (binding rule 2). */
export function UnknownValue({ reason = 'This figure is not in the data, so it is not shown.' }: { reason?: string }) {
  return (
    <span className={styles.unknown} title={reason}>
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
      </svg>
      Unknown
      <span className="sr-only"> ({reason})</span>
    </span>
  );
}
