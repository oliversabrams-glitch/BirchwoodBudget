'use client';
import Link from 'next/link';
import { useRef, useState, useTransition } from 'react';
import { Button } from '@/components/ui';
import { formatGBP } from '@/lib/money';
import type { AskResult } from './types';
import styles from './agent.module.css';

interface StatementOutcome { ok?: boolean; message?: string; error?: string; href?: string }

/** Ask box, suggested questions, answer with figure chips, and the "hand a statement in chat" file input. */
export function AskBox({ name, configured, suggestions }: { name: string; configured: boolean; suggestions: string[] }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<AskResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [file, setFile] = useState<StatementOutcome | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const ask = (q: string) => {
    if (!q.trim()) return;
    setQuestion(q);
    setFailed(null);
    start(async () => {
      try {
        const res = await fetch('/api/agent/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q }) });
        if (!res.ok) throw new Error('request failed');
        setResult((await res.json()) as AskResult);
      } catch {
        setResult(null);
        setFailed(`${name} could not be reached. Try again.`);
      }
    });
  };

  const upload = (f: File | undefined) => {
    if (!f) return;
    setFile(null);
    start(async () => {
      try {
        const body = new FormData();
        body.append('file', f);
        const res = await fetch('/api/agent/statement', { method: 'POST', body });
        setFile((await res.json()) as StatementOutcome);
      } catch {
        setFile({ error: 'The statement could not be sent.' });
      }
      if (fileRef.current) fileRef.current.value = '';
    });
  };

  return (
    <>
      {!configured ? (
        <p className="muted" role="status">{name} is not configured. Answers are off until the AI service is set up (see Settings and the RUNBOOK).</p>
      ) : (
        <>
          {suggestions.map((s) => (
            <button key={s} type="button" className={styles.suggest} disabled={busy} onClick={() => ask(s)}>{s}</button>
          ))}
          <form className={styles.form} onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <label className="muted" htmlFor="agent-question">Ask {name} about your ledger</label>
            <input id="agent-question" className={styles.input} value={question} maxLength={500} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. How much did I spend on groceries last cycle?" />
            <Button type="submit" disabled={busy || !question.trim()}>{busy ? 'Checking the ledger...' : `Ask ${name}`}</Button>
          </form>
        </>
      )}

      {failed ? <p className={styles.warnNote} role="alert">{failed}</p> : null}
      {result ? (
        <div className={styles.answer} aria-live="polite">
          <p>{result.text}</p>
          {result.figures.length > 0 ? (
            <div className={styles.chips}>
              {result.figures.map((f, i) => (
                <Link key={i} href={f.href} className={`${styles.chip} ${f.verified ? '' : styles.chipBad}`} title={f.verified ? 'Verified against the ledger' : (f.reason ?? 'Unverified')}>
                  {f.label}: {formatGBP(Math.abs(f.pence))}{f.verified ? '' : ' (unverified)'}
                </Link>
              ))}
            </div>
          ) : null}
          {result.unbackedAmounts.length > 0 ? (
            <p className={styles.warnNote}>Not checked against the ledger: {result.unbackedAmounts.join(', ')}. Do not rely on these.</p>
          ) : null}
          {result.outcome === 'answered' && result.figures.length > 0 ? <p className={styles.note}>Each figure links to its source rows.</p> : null}
        </div>
      ) : null}

      <div className={styles.form}>
        <label className="muted" htmlFor="agent-file">Hand {name} a statement</label>
        <input id="agent-file" ref={fileRef} className={styles.file} type="file" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
        {file ? (
          <p className={file.ok ? styles.note : styles.warnNote} role="status">
            {file.message ?? file.error}{' '}
            {file.ok ? <Link href={file.href ?? '/import'}>Review on Import</Link> : null}
          </p>
        ) : null}
      </div>
    </>
  );
}
