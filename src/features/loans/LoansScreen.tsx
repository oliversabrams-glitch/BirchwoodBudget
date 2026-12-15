import { Badge, Button, Card, EmptyState, Money, ScreenHeader } from '@/components/ui';
import { monthYear } from '@/features/pots/format';
import { todayIso } from '@/lib/cycles';
import { getDb } from '@/lib/db';
import { formatGBP, formatPenceInput } from '@/lib/money';
import { addLoanAction, archiveLoanAction, recordPaymentAction, updateBalanceAction, updateRateAction } from './actions';
import { getLoansSummary, type LoanView } from './api';
import styles from './loans.module.css';
import { listPayments } from './repo';
import { WhatIf, type WhatIfLoan } from './WhatIf';

function rateText(bp: number | null): string {
  if (bp === null) return 'Rate not set';
  if (bp === 0) return '0% (interest-free)';
  return `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, '0')}% a year`;
}

function LoanCard({ l, paymentCount, lastPaid }: { l: LoanView; paymentCount: number; lastPaid: string | null }) {
  return (
    <Card tone={l.payoffStatus === 'never_pays_off' ? 'warn' : 'default'}>
      <div className="stack">
        <h2 style={{ fontSize: 17 }}>{l.name}</h2>
        {l.lender ? <p className="muted">{l.lender}</p> : null}
        <p className={styles.big}><Money value={l.balancePence} /></p>
        <p className="muted">
          {formatGBP(l.paymentPence)} a month{l.paymentDay ? ` on the ${l.paymentDay}${[11, 12, 13].includes(l.paymentDay % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[l.paymentDay % 10] ?? 'th'}` : ''}
          {l.paymentsLeft !== null ? ` · ${l.paymentsLeft} ${l.paymentsLeft === 1 ? 'payment' : 'payments'} left` : ''}
        </p>
        {l.payoffDate ? (
          <p style={{ fontWeight: 600, color: 'var(--primary)' }}>Clears {monthYear(l.payoffDate)}</p>
        ) : l.payoffStatus === 'paid_off' ? (
          <p style={{ fontWeight: 600, color: 'var(--primary)' }}>Paid off</p>
        ) : (
          <p className={styles.flag} role="status">{l.payoffNote ?? 'Payoff unknown'}</p>
        )}
        <p className="muted">{rateText(l.annualRateBp)} · balance as at {monthYear(l.balanceAsOf)}{l.totalInterestPence ? ` · projected interest ${formatGBP(l.totalInterestPence)}` : ''}</p>
        <p className="muted">{paymentCount} payments recorded{lastPaid ? `, last on ${lastPaid}` : ''}. Payoff figures are a projection from the balance date.</p>
        <details className={styles.details}>
          <summary>Update this loan</summary>
          <div className="stack">
            <form action={updateBalanceAction} className={styles.form}>
              <input type="hidden" name="id" value={l.id} />
              <div className={styles.field}><label htmlFor={`b-${l.id}`}>Balance (£)</label><input id={`b-${l.id}`} name="balance" inputMode="decimal" className={styles.input} required /></div>
              <div className={styles.field}><label htmlFor={`bd-${l.id}`}>As at</label><input id={`bd-${l.id}`} name="asOf" type="date" defaultValue={todayIso()} className={styles.input} required /></div>
              <Button type="submit" variant="ghost">Update balance</Button>
            </form>
            <form action={updateRateAction} className={styles.form}>
              <input type="hidden" name="id" value={l.id} />
              <div className={styles.field}><label htmlFor={`r-${l.id}`}>Annual rate (%), blank if unknown</label><input id={`r-${l.id}`} name="rate" inputMode="decimal" defaultValue={l.annualRateBp === null ? '' : formatPenceInput(l.annualRateBp)} className={styles.input} /></div>
              <Button type="submit" variant="ghost">Save rate</Button>
            </form>
            <form action={recordPaymentAction} className={styles.form}>
              <input type="hidden" name="id" value={l.id} />
              <div className={styles.field}><label htmlFor={`pa-${l.id}`}>Payment (£)</label><input id={`pa-${l.id}`} name="amount" inputMode="decimal" defaultValue={String(Math.floor(l.paymentPence / 100))} className={styles.input} required /></div>
              <div className={styles.field}><label htmlFor={`pd-${l.id}`}>Paid on</label><input id={`pd-${l.id}`} name="paidOn" type="date" defaultValue={todayIso()} className={styles.input} required /></div>
              <div className={styles.field}><label htmlFor={`pt-${l.id}`}>Ledger transaction id (optional)</label><input id={`pt-${l.id}`} name="transactionId" className={styles.input} /></div>
              <Button type="submit" variant="ghost">Record payment</Button>
            </form>
            <form action={archiveLoanAction}><input type="hidden" name="id" value={l.id} /><Button type="submit" variant="ghost">Archive loan</Button></form>
          </div>
        </details>
      </div>
    </Card>
  );
}

export default async function LoansScreen({ error }: { error?: string }) {
  const db = await getDb();
  const asOf = todayIso();
  const [summary, payments] = await Promise.all([getLoansSummary(db, asOf), listPayments(db)]);
  const monthly = summary.loans.reduce((a, l) => a + l.paymentPence, 0);
  const whatIfLoans: WhatIfLoan[] = summary.loans.map((l) => ({
    id: l.id, name: l.name, balancePence: l.balancePence, paymentPence: l.paymentPence, annualRateBp: l.annualRateBp, balanceAsOf: l.balanceAsOf, paymentDay: l.paymentDay,
  }));
  return (
    <div className="stack">
      <ScreenHeader
        title="Loans"
        subtitle={summary.loans.length === 0 ? 'Balances, payments and payoff dates.' : <><Money value={summary.totalBalancePence} showPence={false} /> outstanding across {summary.loans.length} {summary.loans.length === 1 ? 'loan' : 'loans'}, {formatGBP(monthly, { pence: false })} a month.</>}
      />
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      {summary.loans.length === 0 ? <EmptyState title="No loans yet">Add a loan below to see payments left and the payoff date.</EmptyState> : null}
      <div className={styles.grid}>
        {summary.loans.map((l) => {
          const mine = payments.filter((p) => p.loanId === l.id);
          return <LoanCard key={l.id} l={l} paymentCount={mine.length} lastPaid={mine[0]?.paidOn ?? null} />;
        })}
      </div>
      {summary.loans.some((l) => l.payoffStatus === 'never_pays_off') ? <Badge tone="red">A payment does not cover its interest: that loan never pays off.</Badge> : null}
      {whatIfLoans.length > 0 ? <WhatIf loans={whatIfLoans} /> : null}
      <Card>
        <details className={styles.details}>
          <summary>Add a loan</summary>
          <form action={addLoanAction} className={styles.form}>
            <div className={styles.field}><label htmlFor="l-name">Name</label><input id="l-name" name="name" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="l-lender">Lender (optional)</label><input id="l-lender" name="lender" className={styles.input} /></div>
            <div className={styles.field}><label htmlFor="l-bal">Balance (£)</label><input id="l-bal" name="balance" inputMode="decimal" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="l-asof">Balance as at</label><input id="l-asof" name="asOf" type="date" defaultValue={asOf} className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="l-pay">Monthly payment (£)</label><input id="l-pay" name="payment" inputMode="decimal" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="l-day">Payment day (1-31)</label><input id="l-day" name="paymentDay" inputMode="numeric" className={styles.input} /></div>
            <div className={styles.field}><label htmlFor="l-rate">Annual rate (%), blank if unknown</label><input id="l-rate" name="rate" inputMode="decimal" className={styles.input} /></div>
            <Button type="submit">Add loan</Button>
          </form>
        </details>
      </Card>
    </div>
  );
}
