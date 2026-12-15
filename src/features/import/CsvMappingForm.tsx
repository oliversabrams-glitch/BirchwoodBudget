'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui';
import { CSV_DATE_FORMATS } from '@/lib/import/amex-csv';
import { confirmCsvAction } from './actions';
import styles from './import.module.css';

export interface CsvFormProps {
  statementId: string;
  headers: string[];
  delimiter: string;
  suggested: { date: string | null; description: string | null; amount: string | null; reference: string | null; cardMember: string | null; cardLast4: string | null };
  saved: { columns: Record<string, string | null>; dateFormat: string; chargesAre: string } | null;
  headersMatchSaved: boolean | null;
}

/**
 * Amex CSV: the format is unverified, so the user confirms the columns, the date format and the sign convention, and
 * types the statement's opening and closing balance (the CSV prints none). Nothing is pre-selected for the sign.
 */
export function CsvMappingForm(p: CsvFormProps) {
  const router = useRouter();
  const useSaved = p.saved && p.headersMatchSaved;
  const init = (k: 'date' | 'description' | 'amount' | 'reference' | 'cardMember' | 'cardLast4') => (useSaved ? p.saved!.columns[k] ?? '' : p.suggested[k] ?? '');
  const [v, setV] = useState({
    date: init('date'), description: init('description'), amount: init('amount'), reference: init('reference'),
    cardMember: init('cardMember'), cardLast4: init('cardLast4'),
    dateFormat: useSaved ? p.saved!.dateFormat : '', chargesAre: useSaved ? p.saved!.chargesAre : '',
    opening: '', closing: '', periodStart: '', periodEnd: '',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));
  const col = (id: string, label: string, k: 'date' | 'description' | 'amount' | 'reference' | 'cardMember' | 'cardLast4', optional = false) => (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>{label}</label>
      <select id={id} className={styles.input} value={v[k]} onChange={set(k)}>
        <option value="">{optional ? 'Not used' : 'Choose...'}</option>
        {p.headers.map((h) => <option key={h} value={h}>{h}</option>)}
      </select>
    </div>
  );
  const submit = () => start(async () => {
    const r = await confirmCsvAction(p.statementId, { ...v, delimiter: p.delimiter, headers: p.headers });
    if (r.ok) router.refresh(); else setMsg(r.message);
  });
  return (
    <div className={styles.col}>
      {p.saved && p.headersMatchSaved === false ? (
        <p className={styles.warn}>The column headings in this file are different from the saved mapping. Confirm the mapping again before anything is read.</p>
      ) : null}
      {useSaved ? <p className="muted" style={{ margin: 0 }}>Saved mapping loaded. Check it, enter the balances, and confirm.</p> : null}
      <div className={styles.fields}>
        {col('m-date', 'Date column', 'date')}
        {col('m-desc', 'Description column', 'description')}
        {col('m-amt', 'Amount column', 'amount')}
        {col('m-ref', 'Reference column (optional)', 'reference', true)}
        {col('m-mem', 'Card member column (optional)', 'cardMember', true)}
        {col('m-card', 'Card last 4 column (optional)', 'cardLast4', true)}
        <div className={styles.field}>
          <label htmlFor="m-fmt" className={styles.label}>Date format</label>
          <select id="m-fmt" className={styles.input} value={v.dateFormat} onChange={set('dateFormat')}>
            <option value="">Choose...</option>
            {CSV_DATE_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
      </div>
      <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className={styles.label}>In this file, a charge (money you spent) is shown as</legend>
        <div className={styles.radio}>
          <label><input type="radio" name="sign" value="positive" checked={v.chargesAre === 'positive'} onChange={set('chargesAre')} /> a positive amount</label>
          <label><input type="radio" name="sign" value="negative" checked={v.chargesAre === 'negative'} onChange={set('chargesAre')} /> a negative amount</label>
        </div>
      </fieldset>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor="m-open" className={styles.label}>Previous balance owed (from the Amex statement)</label>
          <input id="m-open" className={styles.input} inputMode="decimal" value={v.opening} onChange={set('opening')} placeholder="e.g. 1284.60" />
        </div>
        <div className={styles.field}>
          <label htmlFor="m-close" className={styles.label}>New balance owed (from the Amex statement)</label>
          <input id="m-close" className={styles.input} inputMode="decimal" value={v.closing} onChange={set('closing')} placeholder="e.g. 1497.25" />
        </div>
        <div className={styles.field}>
          <label htmlFor="m-ps" className={styles.label}>Period start (optional, YYYY-MM-DD)</label>
          <input id="m-ps" className={styles.input} value={v.periodStart} onChange={set('periodStart')} />
        </div>
        <div className={styles.field}>
          <label htmlFor="m-pe" className={styles.label}>Period end (optional, YYYY-MM-DD)</label>
          <input id="m-pe" className={styles.input} value={v.periodEnd} onChange={set('periodEnd')} />
        </div>
      </div>
      <p className="muted" style={{ margin: 0 }}>A CSV prints no balances, so the file is checked against the two balances you enter. If they do not tie, nothing can be posted.</p>
      {msg ? <p role="alert" className={styles.error}>{msg}</p> : null}
      <div><Button onClick={submit} disabled={busy}>{busy ? 'Reading...' : 'Confirm and read the file'}</Button></div>
    </div>
  );
}
