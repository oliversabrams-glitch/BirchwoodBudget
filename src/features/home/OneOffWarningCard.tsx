'use client';
import { useActionState } from 'react';
import { Badge, Button, Card, Money } from '@/components/ui';
import { planAroundWarning, type PlanState } from './actions';
import { dueLabel, monthLong, type WarningVm } from './model';
import styles from './home.module.css';

export function OneOffWarningCard({ w }: { w: WarningVm }) {
  const [state, action, pending] = useActionState<PlanState, FormData>(planAroundWarning, { status: 'idle', message: null });
  const month = monthLong(w.cycleId);
  const done = w.planned || state.status === 'done';

  if (done) {
    return (
      <Card tone="ok" aria-label="One-off planned">
        <p className={styles.doneText}>
          {month} is planned around the <Money value={w.amountPence} showPence={false} /> {w.name}
          {w.flexibleAfterPence !== null ? <>: flexible set to <Money value={w.flexibleAfterPence} showPence={false} /> for that cycle only.</> : '.'}
        </p>
      </Card>
    );
  }

  return (
    <Card tone={w.covered ? 'default' : 'warn'} aria-label="One-off next cycle">
      <div className={styles.warnRow}>
        <div className={styles.warnBody}>
          <Badge tone={w.covered ? 'green' : 'red'}>{w.covered ? 'One-off next cycle, covered' : 'One-off next cycle'}</Badge>
          <h2 className={styles.h2}>
            {w.name}, <Money value={w.amountPence} showPence={false} />, due {dueLabel(w.dueOn)}
          </h2>
          {w.covered ? (
            <p className={styles.p}>The pot will hold the full amount by the due date. Nothing to find.</p>
          ) : (
            <p className={styles.p}>
              {w.potId === null ? 'No pot covers it. ' : 'The pot will not hold it in time. '}
              {w.flexibleBeforePence !== null && w.flexibleAfterPence !== null ? (
                <>
                  {month}&rsquo;s flexible budget drops from <Money value={w.flexibleBeforePence} showPence={false} /> to{' '}
                  <Money value={w.flexibleAfterPence} showPence={false} /> unless you move money.{' '}
                </>
              ) : (
                <>{month}&rsquo;s flexible budget after this is <Money value={null} unknownReason="The flexible budget for that cycle is not available." />. </>
              )}
              {w.shortfallPence !== null ? (
                <>That is <Money value={w.shortfallPence} showPence={false} /> to find.</>
              ) : (
                <>The shortfall is <Money value={null} unknownReason="The shortfall could not be worked out from the data." />.</>
              )}
            </p>
          )}
          {state.status === 'unavailable' || state.status === 'error' ? (
            <p className={styles.p} role="status">{state.message}</p>
          ) : null}
        </div>
        <div className={styles.warnActions}>
          {w.canPlan ? (
            <form action={action}>
              <input type="hidden" name="potId" value={w.potId ?? ''} />
              <input type="hidden" name="cycleId" value={w.cycleId} />
              <Button type="submit" disabled={pending}>{pending ? 'Planning...' : `Plan ${month} around it`}</Button>
            </form>
          ) : null}
          <Button href="/pots" variant="ghost">See pots</Button>
        </div>
      </div>
    </Card>
  );
}
