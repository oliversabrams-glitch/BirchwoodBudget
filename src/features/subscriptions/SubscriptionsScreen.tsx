import { Badge, Button, Card, EmptyState, Money, ScreenHeader, type BadgeTone } from '@/components/ui';
import { getDb } from '@/lib/db';
import { cancelSubscription, ignoreSubscription, restoreSubscription } from './actions';
import { cancelPlanFor, listSubscriptions, subscriptionTotals, type Subscription, type SubscriptionFlag } from './repo';
import { formatGBP } from '@/lib/money';
import styles from './subscriptions.module.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthYear = (d: string | null) => (d ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : 'earlier');
const PER: Record<string, string> = { monthly: 'a month', annual: 'a year', weekly: 'a week', quarterly: 'a quarter' };

function flagView(f: SubscriptionFlag): { label: string; tone: BadgeTone } {
  switch (f.kind) {
    case 'price_rise': return { label: `Up ${formatGBP(f.toPence - f.fromPence)} since ${monthYear(f.since)}`, tone: 'amber' };
    case 'duplicate': return { label: f.reason === 'two_accounts' ? 'On both accounts' : 'Charged twice this cycle', tone: 'amber' };
    case 'new': return { label: 'New since last import', tone: 'amber' };
    case 'charge_after_cancel': return { label: 'Charged again after cancel request', tone: 'red' };
  }
}

function detail(s: Subscription): string {
  const acct = s.accountName ? `${s.accountName}${s.accountLast4 ? ` ••${s.accountLast4}` : ''}` : 'account unknown';
  if (s.lastAmountPence === null || s.cadence === 'unknown') return `Cost unknown · ${acct}`;
  return `${formatGBP(s.lastAmountPence)} ${PER[s.cadence]} · ${acct}`;
}

/** Screen 7: recurring charges across both accounts, with flags and a prepared (user-run) cancellation. */
export default async function SubscriptionsScreen() {
  const db = await getDb();
  const all = await listSubscriptions(db);
  const subs = all.filter((s) => s.status !== 'ignored');
  const ignored = all.filter((s) => s.status === 'ignored');
  const totals = subscriptionTotals(subs);
  const accounts = [...new Set(subs.map((s) => s.accountName).filter((x): x is string => !!x))];
  return (
    <div className="stack">
      <ScreenHeader
        title="Subscriptions"
        subtitle={
          totals.counted === 0
            ? 'Recurring charges across both accounts.'
            : (
              <>
                {totals.counted} recurring charge{totals.counted === 1 ? '' : 's'} found across {accounts.join(' and ') || 'your accounts'}:{' '}
                {totals.monthlyExact ? '' : 'about '}<Money value={totals.monthlyPence} /> a month, <Money value={totals.annualPence} /> a year.
                {totals.unknownCount > 0 ? ` ${totals.unknownCount} more with a cost that could not be worked out.` : ''}
              </>
            )
        }
      />
      {subs.length === 0 ? (
        <Card>
          <EmptyState title="No subscriptions found yet">A charge is treated as a subscription once it repeats on a regular schedule, for example three monthly charges in a row.</EmptyState>
        </Card>
      ) : (
        <Card>
          <div className={styles.list}>
            {subs.map((s) => {
              const flags = s.flags.map(flagView);
              return (
                <div key={s.id} className={`${styles.row} ${s.status === 'stopped' || s.status === 'cancelled' ? styles.stopped : ''}`} id={s.id}>
                  <div className={styles.main}>
                    <p className={styles.name}>{s.merchant}</p>
                    <p className={styles.detail}>{detail(s)}</p>
                  </div>
                  <div className={styles.flags}>
                    {s.status === 'cancel_requested' ? <Badge tone="blue">Cancel requested</Badge> : null}
                    {s.status === 'stopped' ? <Badge tone="green">Stopped</Badge> : null}
                    {s.status === 'cancelled' ? <Badge tone="green">Cancelled</Badge> : null}
                                        {flags.map((f) => <Badge key={f.label} tone={f.tone}>{f.label}</Badge>)}
                    {flags.length === 0 && s.status === 'active' ? <Badge>No change</Badge> : null}
                  </div>
                  {s.status === 'active' ? (
                    <div className={styles.flags}>
                      <form action={cancelSubscription}>
                        <input type="hidden" name="id" value={s.id} />
                        <Button type="submit" variant="ghost">Cancel this</Button>
                      </form>
                      <form action={ignoreSubscription}>
                        <input type="hidden" name="id" value={s.id} />
                        <Button type="submit" variant="ghost">Ignore</Button>
                      </form>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      )}
      {ignored.length > 0 ? (
        <Card>
          <details>
            <summary>Ignored ({ignored.length})</summary>
            <div className={styles.list} style={{ marginTop: 10 }}>
              {ignored.map((s) => (
                <div key={s.id} className={styles.row}>
                  <div className={styles.main}>
                    <p className={styles.name}>{s.merchant}</p>
                    <p className={styles.detail}>{detail(s)}</p>
                  </div>
                  <form action={restoreSubscription}>
                    <input type="hidden" name="id" value={s.id} />
                    <Button type="submit" variant="ghost">Stop ignoring</Button>
                  </form>
                </div>
              ))}
            </div>
          </details>
        </Card>
      ) : null}
      {subs.filter((s) => s.status === 'cancel_requested').map((s) => {
        const plan = cancelPlanFor(s);
        return (
          <Card key={s.id} tone="ok" as="section" aria-label={`Cancellation prepared: ${s.merchant}`}>
            <div className={styles.prepared}>
              <h2 style={{ fontSize: 17 }}>Cancellation prepared: {s.merchant}</h2>
              <ol>{plan.steps.map((step) => <li key={step}>{step}</li>)}</ol>
              <p className="muted">Draft message (you send it):</p>
              <pre className={styles.draft}>{plan.draft}</pre>
              <p className="muted">Birch never signs in to the merchant or your bank, and never cancels anything itself.</p>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
