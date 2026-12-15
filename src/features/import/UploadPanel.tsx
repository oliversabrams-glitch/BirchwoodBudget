'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type DragEvent } from 'react';
import { Button } from '@/components/ui';
import { createAccountAction } from './actions';
import styles from './import.module.css';

export interface AccountOption { id: string; label: string; institution: 'investec' | 'amex' | 'other' }

/** Step 1: choose or create the account (name + last 4 only), then drop or pick a PDF/CSV. */
export function UploadPanel({ accounts }: { accounts: AccountOption[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [accountId, setAccountId] = useState('');
  const [creating, setCreating] = useState(accounts.length === 0);
  const [newName, setNewName] = useState('');
  const [newInst, setNewInst] = useState<'investec' | 'amex'>('investec');
  const [newLast4, setNewLast4] = useState('');
  const [over, setOver] = useState(false);
  const [busy, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  async function send(file: File) {
    setMessage(null);
    let chosen = accountId;
    if (creating) {
      const r = await createAccountAction({ name: newName, institution: newInst, maskLast4: newLast4 });
      if (!r.ok || !r.id) { setMessage(r.message ?? 'The account could not be created.'); return; }
      chosen = r.id;
    }
    const body = new FormData();
    body.set('file', file);
    if (chosen) body.set('accountId', chosen);
    const res = await fetch('/api/import/upload', { method: 'POST', body });
    const json = (await res.json()) as { ok: boolean; statementId?: string; message?: string; existingStatementId?: string };
    if (json.ok && json.statementId) {
      startTransition(() => router.push(`/import?statement=${json.statementId}`));
    } else {
      setMessage(json.message ?? 'The upload failed.');
      if (json.existingStatementId) startTransition(() => router.push(`/import?statement=${json.existingStatementId}`));
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files[0];
    if (f) void send(f);
  }

  return (
    <div className={styles.col}>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor="imp-account" className={styles.label}>Account</label>
          <select id="imp-account" className={styles.input} value={creating ? 'new' : accountId} onChange={(e) => {
            if (e.target.value === 'new') setCreating(true); else { setCreating(false); setAccountId(e.target.value); }
          }}>
            <option value="">Detect from the statement (Investec PDF)</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            <option value="new">New account...</option>
          </select>
        </div>
      </div>
      {creating ? (
        <div className={styles.fields}>
          <div className={styles.field}>
            <label htmlFor="imp-name" className={styles.label}>Account name</label>
            <input id="imp-name" className={styles.input} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} />
          </div>
          <div className={styles.field}>
            <label htmlFor="imp-inst" className={styles.label}>Bank</label>
            <select id="imp-inst" className={styles.input} value={newInst} onChange={(e) => setNewInst(e.target.value as 'investec' | 'amex')}>
              <option value="investec">Investec current account</option>
              <option value="amex">Amex card</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="imp-last4" className={styles.label}>Last 4 digits only</label>
            <input id="imp-last4" className={styles.input} value={newLast4} inputMode="numeric" maxLength={4} pattern="[0-9]{4}" onChange={(e) => setNewLast4(e.target.value.replace(/\D/g, ''))} />
          </div>
        </div>
      ) : null}
      <div
        className={`${styles.drop} ${over ? styles.dropOver : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}
      >
        <span>Drop an Investec statement (PDF) or an Amex statement (CSV) here</span>
        <input
          ref={input} type="file" accept=".pdf,.csv,application/pdf,text/csv" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); e.target.value = ''; }}
        />
        <Button onClick={() => input.current?.click()} disabled={busy}>Choose a file</Button>
      </div>
      {message ? <p role="alert" className={styles.error}>{message}</p> : null}
      <p className="muted" style={{ margin: 0 }}>Nothing posts to the ledger until the statement ties to its printed closing balance and you approve it.</p>
    </div>
  );
}
