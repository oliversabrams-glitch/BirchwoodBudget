import { Button, Card, EmptyState, Money, ProgressBar, Ring, StackedColumns, UnknownValue } from '@/components/ui';
import { isDemoMode } from '@/lib/config';
import { getDb } from '@/lib/db';
import { formatGBP } from '@/lib/money';
import { tokens } from '@/styles/tokens';
import { OneOffWarningCard } from './OneOffWarningCard';
import { loadHome } from './load';
import { cycleRange, monthLong, shortDate, trendAverage } from './model';
import styles from './home.module.css';

/** Home: last closed cycle hero, one-off warning, bucket bars, 12-cycle trend, savings pointers, coming up. */
export default async function HomeScreen() {
  const db = await getDb();
  const h = await loadHome(db);
  const month = monthLong(h.cycle.id);
  const nextMonth = monthLong(h.nextCycleId);
  const { hero } = h;
  const avg = trendAverage(h.trend);
  const anyTrend = h.trend.some((c) => !c.noData);

  return (
    <div className={styles.stack}>
      {isDemoMode() ? <p className={styles.sample}>Sample data: demo mode. These figures are invented.</p> : null}

      <section className={styles.hero} aria-label="Last closed cycle">
        {hero.percent !== null ? (
          <Ring percent={hero.percent} ariaLabel={`${Math.round(hero.percent)}% of the budget spent`} />
        ) : (
          <div style={{ width: 132, textAlign: 'center' }}><UnknownValue reason="No budget is set for this cycle, so there is no percentage." /></div>
        )}
        <div className={styles.heroMid}>
          <p className={styles.eyebrow}>{month} cycle · {cycleRange(h.cycle)} · closed</p>
          <h1 className={styles.headline}>
            {hero.underPence === null ? (
              <UnknownValue reason="No budget summary is available for this cycle." />
            ) : hero.state === 'on' ? (
              'On budget'
            ) : (
              <>{formatGBP(Math.abs(hero.underPence), { pence: false })} {hero.state === 'under' ? 'under' : 'over'} budget</>
            )}
          </h1>
          <p className={styles.sub}>
            <Money value={hero.spentPence} showPence={false} unknownReason="Spend for this cycle is not available." /> spent of{' '}
            <Money value={hero.budgetPence} showPence={false} unknownReason="No budget is set for this cycle." />.
          </p>
        </div>
        <div className={styles.stats}>
          <div className={styles.stat}>
            <p className={styles.statLabel}>Safe to spend, {nextMonth}</p>
            <p className={`${styles.statValue} ${styles.statGood}`}><Money value={h.safeToSpendPence} showPence={false} unknownReason="Safe-to-spend is not available yet." /></p>
          </div>
          <div className={styles.stat}>
            <p className={styles.statLabel}>Into pots</p>
            <p className={styles.statValue}><Money value={h.intoPotsPence} showPence={false} unknownReason="No pots are set up yet." /></p>
          </div>
          <div className={styles.stat}>
            <p className={styles.statLabel}>Loans left</p>
            <p className={styles.statValue}><Money value={h.loansLeftPence} showPence={false} unknownReason="No loans are recorded yet." /></p>
          </div>
        </div>
      </section>

      {h.warning ? <OneOffWarningCard w={h.warning} /> : null}

      <Card>
        <div className={styles.col}>
          <h2 className={styles.h2}>Where the cycle went</h2>
          {h.bucketBars.length === 0 ? (
            <EmptyState title="No budget figures for this cycle">Set a budget to see spent against budget by bucket.</EmptyState>
          ) : (
            h.bucketBars.map((b) => (
              <div key={b.bucket}>
                <div className={styles.rowTop}>
                  <span>{b.label}</span>
                  <span><Money value={b.spentPence} showPence={false} /> of <Money value={b.budgetPence} showPence={false} /></span>
                </div>
                <div className={styles.barGap}>
                  <ProgressBar value={b.spentPence} max={b.budgetPence} color={tokens.bucket[b.bucket]} label={`${b.label} spent against budget`} />
                </div>
              </div>
            ))
          )}
          <p className={styles.muted}>You manage the flexible bucket. Fixed and pots are planned once for the year.</p>
        </div>
      </Card>

      <Card>
        <div className={styles.col}>
          <div className={styles.head}>
            <h2 className={styles.h2}>Last 12 cycles</h2>
            <Button href="/spending" variant="ghost">Open spending history</Button>
          </div>
          {anyTrend ? (
            <>
              <StackedColumns
                height={140}
                minWidth={360}
                budgetLine={h.budgetPence !== null ? { value: h.budgetPence, label: 'Budget' } : undefined}
                columns={h.trend.map((c) => ({
                  id: c.cycleId,
                  label: c.label,
                  segments: (['fixed', 'non_monthly', 'flexible'] as const).map((b) => ({ value: c.byBucket[b], color: tokens.bucket[b], label: b })),
                  ariaLabel: c.noData ? `${c.label} cycle, no data` : `${c.label} cycle, ${formatGBP(c.totalPence, { pence: false })}`,
                }))}
              />
              <p className={styles.muted}>
                {avg ? `Average ${formatGBP(avg.averagePence, { pence: false })} a cycle over ${avg.cycles} cycle${avg.cycles === 1 ? '' : 's'} with data.` : ''}
                {' '}Fixed, non-monthly and flexible stacked.
              </p>
            </>
          ) : (
            <EmptyState title="No spending history yet">Import and approve statements to see the last 12 cycles.</EmptyState>
          )}
        </div>
      </Card>

      <Card>
        <div className={styles.col}>
          <div className={styles.head}>
            <h2 className={styles.h2}>Where savings could be made</h2>
            <Button href="/insights" variant="ghost">See all pointers</Button>
          </div>
          {h.pointers.length === 0 ? (
            <EmptyState title="No pointers yet">Pointers appear once there is enough history to compare.</EmptyState>
          ) : (
            <div className={styles.list}>
              {h.pointers.map((p) => (
                <a key={p.id} href={p.evidenceHref} className={styles.tip}>
                  <span className={styles.tipTitle}>{p.title}</span>
                  <span className={styles.tipSave}>{formatGBP(p.annualSavingPence, { pence: false })} a year</span>
                </a>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <div className={styles.col}>
          <h2 className={styles.h2}>Coming up in {nextMonth}</h2>
          {h.upcoming.length === 0 ? (
            <p className={styles.muted}>Nothing scheduled that we know of.</p>
          ) : (
            h.upcoming.map((u, i) => (
              <div key={`${u.label}-${u.date}-${i}`} className={styles.rowTop}>
                <span>{u.label}{u.isTransfer ? ' (transfer, not spend)' : ''}</span>
                <span className="muted">{shortDate(u.date)} · <Money value={u.amountPence} unknownReason="The amount is not known." /></span>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
