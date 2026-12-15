'use client';
import { useState } from 'react';
import { Badge, Card, Chip, Money } from '@/components/ui';
import { formatGBP, MoneyParseError, parsePence } from '@/lib/money';
import { monthYear } from '@/features/pots/format';
import { whatIfPayment, type Schedule, type ScheduleInput } from './schedule';
import styles from './loans.module.css';

export interface WhatIfLoan extends ScheduleInput { id: string; name: string }

const PRESET_STEPS = [0, 5000, 10000]; // current, +£50, +£100 (the mock-up's offers)

function describe(s: Schedule): string {
  switch (s.status) {
    case 'ok': return `${s.paymentsLeft} ${s.paymentsLeft === 1 ? 'payment' : 'payments'} left${s.payoffDate ? `, clears ${monthYear(s.payoffDate)}` : ', payoff date unknown (payment day not set)'}`;
    case 'paid_off': return 'Already paid off';
    case 'rate_unknown': return 'Unknown: rate not set';
    case 'never_pays_off': return 'Never pays off: the payment does not cover the monthly interest';
    case 'beyond_horizon': return 'More than 100 years away';
  }
}

export function WhatIf({ loans }: { loans: WhatIfLoan[] }) {
  const [loanId, setLoanId] = useState((loans.find((l) => l.annualRateBp !== null) ?? loans[0])?.id ?? '');
  const [pick, setPick] = useState<number | 'custom'>(0);
  const [custom, setCustom] = useState('');
  const loan = loans.find((l) => l.id === loanId);
  if (!loan) return null;

  let newPayment: number | null = null;
  let customError: string | null = null;
  if (pick === 'custom') {
    if (custom.trim() !== '') {
      try {
        const p = parsePence(custom);
        if (p <= 0) customError = 'Enter an amount above £0';
        else newPayment = p;
      } catch (e) {
        if (e instanceof MoneyParseError) customError = 'Enter an amount like 250 or 250.00';
        else throw e;
      }
    }
  } else {
    newPayment = loan.paymentPence + pick;
  }
  const w = newPayment === null ? null : whatIfPayment(loan, newPayment);

  return (
    <Card>
      <div className="stack">
        <h2 style={{ fontSize: 17 }}>What if you pay more on {loans.length > 1 ? 'a loan' : `the ${loan.name}`}?</h2>
        {loans.length > 1 ? (
          <div className={styles.chips} role="group" aria-label="Loan">
            {loans.map((l) => <Chip key={l.id} label={l.name} selected={l.id === loanId} onClick={() => { setLoanId(l.id); setPick(0); }} />)}
          </div>
        ) : null}
        <div className={styles.chips} role="group" aria-label="Monthly payment">
          {PRESET_STEPS.map((step) => (
            <Chip key={step} label={step === 0 ? `${formatGBP(loan.paymentPence)} (now)` : formatGBP(loan.paymentPence + step)} selected={pick === step} onClick={() => setPick(step)} />
          ))}
          <Chip label="Custom" selected={pick === 'custom'} onClick={() => setPick('custom')} />
        </div>
        {pick === 'custom' ? (
          <div className={styles.field}>
            <label htmlFor="whatif-custom">Monthly payment (£)</label>
            <input id="whatif-custom" className={styles.input} inputMode="decimal" value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={customError ? true : undefined} />
            {customError ? <span role="alert" className={styles.errorText}>{customError}</span> : null}
          </div>
        ) : null}
        {w && newPayment !== null ? (
          <div className="stack" aria-live="polite">
            <p><strong>Now:</strong> {formatGBP(loan.paymentPence)} a month, {describe(w.current)}</p>
            <p><strong>At {formatGBP(newPayment)}:</strong> {describe(w.alternative)}</p>
            {w.alternative.status === 'ok' ? <p>Total interest: <Money value={w.alternative.totalInterestPence} /></p> : null}
            {w.paymentsSooner !== null && w.interestSavedPence !== null ? (
              <p>
                <Badge tone={w.paymentsSooner > 0 ? 'green' : 'neutral'}>
                  {w.paymentsSooner === 0 ? 'No change in payments' : w.paymentsSooner > 0 ? `${w.paymentsSooner} ${w.paymentsSooner === 1 ? 'month' : 'months'} sooner` : `${-w.paymentsSooner} months later`}
                </Badge>{' '}
                Interest {w.interestSavedPence >= 0 ? 'saved' : 'extra'}: <Money value={Math.abs(w.interestSavedPence)} />.
              </p>
            ) : (
              <p className="muted">No comparison is possible: {w.current.status === 'rate_unknown' ? 'the rate is not set.' : 'one of the two cases does not pay off.'}</p>
            )}
            {w.extraPerMonthPence !== 0 ? (
              <p className="muted">Flexible budget {w.extraPerMonthPence > 0 ? 'drops' : 'rises'} by {formatGBP(Math.abs(w.extraPerMonthPence))} a month.</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
