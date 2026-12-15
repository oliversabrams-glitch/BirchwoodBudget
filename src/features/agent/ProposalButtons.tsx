'use client';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui';
import { decideProposalAction } from './actions';
import styles from './agent.module.css';

/** Approve / reject a pending proposal. Nothing changes until one of these is pressed. */
export function ProposalButtons({ id, evidenceHref }: { id: string; evidenceHref: string | null }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const decide = (d: 'approve' | 'reject') =>
    start(async () => {
      const r = await decideProposalAction(id, d);
      setError(r.error);
    });
  return (
    <>
      <div className={styles.actions}>
        <Button variant="ghost" disabled={pending} onClick={() => decide('approve')}>Approve rule</Button>
        <Button variant="ghost" disabled={pending} onClick={() => decide('reject')}>Reject</Button>
        {evidenceHref ? <Button variant="ghost" href={evidenceHref}>See the evidence</Button> : null}
      </div>
      {error ? <p className={styles.warnNote} role="alert">{error}</p> : null}
    </>
  );
}
