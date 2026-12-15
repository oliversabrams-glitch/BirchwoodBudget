import Link from 'next/link';
import { Badge, Card, Money, ScreenHeader, StackedColumns, Table, type Column } from '@/components/ui';
import { addCycles, cycleById } from '@/lib/cycles';
import { formatDate } from '@/lib/format';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getDb } from '@/lib/db';
import { formatGBP, type Pence } from '@/lib/money';
import { tokens } from '@/styles/tokens';
import { BudgetCell } from './BudgetCell';
import styles from './budget.module.css';
import {
  defaultCycleId, getCycleView, getSafeToSpendDetail, getYearPlan, type CycleView, type SafeToSpendDetail, type YearPlanView,
} from './service';

const gbp = (p: Pence) => formatGBP(p, { pence: p % 100 !== 0 });
function ordinal(iso: string): string {
  const d = Number(iso.slice(8));
  const suffix = d % 100 >= 11 && d % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[d % 10] ?? 'th';
  return `${d}${suffix}`;
}
/** Pence with pence shown only when non-zero; null renders as Unknown with the reason (binding rule 2). */
function Amt({ value, reason }: { value: Pence | null; reason?: string }) {
  return value === null ? <Money value={null} unknownReason={reason} /> : <span style={{ fontVariantNumeric: 'tabular-nums' }}>{gbp(value)}</span>;
}
const CYCLE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

export interface BudgetSearchParams {
  view?: string;
  cycle?: string;
}

export default async function BudgetScreen({ searchParams }: { searchParams?: BudgetSearchParams } = {}) {
  const db = await getDb();
  const view = searchParams?.view === 'year' ? 'year' : 'cycle';
  const startDay = await getCycleStartDay(db);
  const cycleId = searchParams?.cycle && CYCLE_RE.test(searchParams.cycle) ? searchParams.cycle : await defaultCycleId(db);
  const cycle = cycleById(cycleId, startDay);
  return (
    <div className="stack">
      <div className={styles.head}>
        <ScreenHeader
          title="Budget"
          subtitle={`Cycles run ${ordinal(cycle.start)} to ${ordinal(cycle.end)}. Underspend on flexible rolls forward.`}
        />
        <nav className={styles.views} aria-label="Budget view">
          <Link href={`/budget?cycle=${cycleId}`} className={`${styles.view} ${view === 'cycle' ? styles.viewActive : ''}`} aria-current={view === 'cycle' ? 'page' : undefined}>
            {cycle.name.split(' ')[0]} cycle
          </Link>
          <Link href="/budget?view=year" className={`${styles.view} ${view === 'year' ? styles.viewActive : ''}`} aria-current={view === 'year' ? 'page' : undefined}>
            Year plan
          </Link>
        </nav>
      </div>
      {view === 'year' ? <YearPlan plan={await getYearPlan(db)} /> : <CycleSection data={await getCycleView(db, cycleId)} safe={await getSafeToSpendDetail(db, addCycles(cycleId, 1))} />}
    </div>
  );
}

function Left({ left }: { left: Pence | null }) {
  if (left === null) return <span className="muted">No budget</span>;
  if (left < 0) return <span className={styles.over}>{gbp(-left)} over</span>;
  return <>{gbp(left)}</>;
}

function CycleSection({ data, safe }: { data: CycleView; safe: SafeToSpendDetail }) {
  const prev = addCycles(data.cycle.id, -1);
  const next = addCycles(data.cycle.id, 1);
  return (
    <div className={styles.tables}>
      <Card>
        <div className={styles.picker}>
          <Link href={`/budget?cycle=${prev}`} className={styles.nav} aria-label="Previous cycle">&larr; Prev</Link>
          <div className={styles.pickerLabel}>
            <strong>{data.cycle.name}</strong>{' '}
            {data.isOpen ? <Badge tone="amber">In progress</Badge> : data.isFuture ? <Badge tone="blue">Not started</Badge> : null}
            <p className="muted">{formatDate(data.cycle.start, { year: data.cycle.start.slice(0, 4) !== data.cycle.end.slice(0, 4) })} to {formatDate(data.cycle.end)}</p>
          </div>
          <Link href={`/budget?cycle=${next}`} className={styles.nav} aria-label="Next cycle">Next &rarr;</Link>
        </div>
      </Card>

      {!data.hasAnyBudget ? (
        <Card tone="warn"><p>No budget is set for this cycle yet. Use Edit on a category and choose &ldquo;Every cycle&rdquo; to set the year plan.</p></Card>
      ) : null}

      {data.tables.map((t) => (
        <Card key={t.bucket} as="section" aria-label={`${t.label} budget`}>
          <h2 className={styles.h2}>{t.label}</h2>
          {t.lines.length === 0 ? <p className="muted">No categories in this bucket.</p> : (
            <Table minWidth={420} caption={`${t.label} categories: budget, actual and left`}>
              <thead><tr><th scope="col" style={{ width: '40%' }}>Category</th><th scope="col" data-num>Budget</th><th scope="col" data-num>Actual</th><th scope="col" data-num>Left</th></tr></thead>
              <tbody>
                {t.lines.map((l) => (
                  <tr key={l.categoryId}>
                    <th scope="row">{l.name}</th>
                    <td data-num>
                      <BudgetCell categoryId={l.categoryId} name={l.name} budgetPence={l.budgetPence} source={l.budgetSource} cycleId={data.cycle.id} />
                    </td>
                    <td data-num><Link href={`/query?category=${l.categoryId}&cycle=${data.cycle.id}`}>{gbp(l.actualPence)}</Link></td>
                    <td data-num><Left left={l.leftPence} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><th scope="row">{t.label} total</th><td data-num>{gbp(t.totalBudgetPence)}</td><td data-num>{gbp(t.totalActualPence)}</td><td data-num><Left left={t.totalLeftPence} /></td></tr>
              </tfoot>
            </Table>
          )}
          {t.unbudgetedCount > 0 ? (
            <p className={`muted ${styles.note}`}>{t.unbudgetedCount} categor{t.unbudgetedCount === 1 ? 'y has' : 'ies have'} no budget set, so {t.unbudgetedCount === 1 ? 'it adds' : 'they add'} nothing to the budget total.</p>
          ) : null}
          {t.bucket === 'flexible' ? <FlexNote data={data} /> : null}
        </Card>
      ))}

      {data.uncategorised.count > 0 ? (
        <Card tone="warn" as="section" aria-label="Uncategorised spending">
          <h2 className={styles.h2}>Uncategorised</h2>
          <p>
            <strong>{gbp(data.uncategorised.pence)}</strong> across {data.uncategorised.count} payment{data.uncategorised.count === 1 ? '' : 's'} has no category.
            It is not counted in any bucket above, so the totals understate spending until it is categorised.{' '}
            <Link href={`/query?cycle=${data.cycle.id}`}>See this cycle in Query</Link>.
          </p>
        </Card>
      ) : null}

      <Card as="section" aria-label="Cycle summary">
        <p>
          All buckets: <strong>{gbp(data.totalActualPence)}</strong> {data.isOpen ? 'spent so far' : 'spent'} of <strong>{gbp(data.totalBudgetPence)}</strong>.
        </p>
      </Card>

      <SafeCard safe={safe} cycleName={cycleById(addCycles(data.cycle.id, 1), 24).name} nextId={addCycles(data.cycle.id, 1)} />
    </div>
  );
}

function FlexNote({ data }: { data: CycleView }) {
  const flex = data.tables.find((t) => t.bucket === 'flexible');
  if (!flex) return null;
  if (!data.rolloverEnabled) return <p className={`muted ${styles.note}`}>Rollover is switched off in Settings, so flexible underspend does not carry forward.</p>;
  return (
    <div className={styles.note}>
      {data.rollover.unknownReason ? (
        <p className="muted">Rolled in: <Money value={null} unknownReason={data.rollover.unknownReason} /></p>
      ) : (
        <p className="muted">Rolled in from the previous cycle: <strong>{gbp(data.rollover.pence)}</strong>{data.rollover.provisional ? ' (so far, that cycle is still open)' : ''}.</p>
      )}
      {data.rollsIntoNext ? (
        <p>
          {gbp(data.rollsIntoNext.pence)} of flexible underspend {data.rollsIntoNext.provisional ? 'would roll' : 'rolls'} into {cycleById(addCycles(data.cycle.id, 1), 24).name.split(' ')[0]}
          {data.rollsIntoNext.provisional ? ' if nothing more is spent' : ''}.
        </p>
      ) : null}
    </div>
  );
}

function SafeCard({ safe, cycleName, nextId }: { safe: SafeToSpendDetail; cycleName: string; nextId: string }) {
  return (
    <Card as="section" aria-label="Safe to spend" tone={safe.known && safe.plannedAround.length === 0 ? 'default' : 'warn'}>
      <h2 className={styles.h2}>Safe to spend in {cycleName}</h2>
      {!safe.known ? (
        <>
          <p className={styles.tileValue}><Money value={null} unknownReason={safe.reason} /></p>
          <p className="muted">{safe.reason}</p>
        </>
      ) : (
        <>
          <p className={styles.tileValue}><Amt value={safe.value.safeToSpendPence} /></p>
          <p className="muted">
            Flexible budget {gbp(safe.value.flexibleBudgetPence)} + rolled over {gbp(safe.value.rolloverPence)}
            {safe.value.uncoveredOneOffsPence > 0 ? ` - uncovered one-offs ${gbp(safe.value.uncoveredOneOffsPence)}` : ''}.
            {safe.rolloverProvisional ? ' The rollover uses spending so far in a cycle that is still open.' : ''}
          </p>
          {safe.plannedAround.map((p) => (
            <p key={p.name} className={styles.flag}>
              Flexible budget reduced from {gbp(safe.baseFlexibleBudgetPence)} to {gbp(safe.value.flexibleBudgetPence)}: you planned {nextId} around {p.name} ({gbp(p.shortfallPence)}).
            </p>
          ))}
          {safe.uncoveredOneOffs.length > 0 ? (
            <ul className={styles.list}>{safe.uncoveredOneOffs.map((u) => <li key={u.name}>{u.name}: {gbp(u.shortfallPence)} not covered by a pot</li>)}</ul>
          ) : null}
        </>
      )}
    </Card>
  );
}

function diffText(d: Pence | null): React.ReactNode {
  if (d === null) return <span className="muted">Unknown</span>;
  if (d === 0) return <span className="muted">On plan</span>;
  return d > 0 ? <span className={styles.under}>{gbp(d)} under</span> : <span className={styles.over}>{gbp(-d)} over</span>;
}

function YearPlan({ plan }: { plan: YearPlanView }) {
  const s = plan.oneOffSummary;
  const columns: Column[] = plan.planCycles.map((id, i) => {
    const per = plan.perCycleTotals[i];
    const items = plan.oneOffs.filter((o) => o.cycleId === id && o.amountPence !== null);
    const sum = (c: string) => items.filter((o) => o.coverage === c).reduce((a, o) => a + (o.amountPence ?? 0), 0);
    const covered = sum('covered');
    const uncovered = sum('uncovered');
    const unknown = sum('unknown');
    return {
      id, label: per.label,
      ariaLabel: `${per.label}: planned ${gbp(per.planPence)}${items.length ? `, plus ${gbp(covered + uncovered + unknown)} of one-offs` : ''}`,
      segments: [
        { value: per.planPence, color: tokens.primary, label: `Planned budget ${gbp(per.planPence)}` },
        ...(covered ? [{ value: covered, color: '#D98A2B', label: `One-off paid from its pot ${gbp(covered)}` }] : []),
        ...(uncovered ? [{ value: uncovered, color: tokens.danger, label: `One-off with no pot ${gbp(uncovered)}` }] : []),
        ...(unknown ? [{ value: unknown, color: tokens.muted, label: `One-off, coverage unknown ${gbp(unknown)}` }] : []),
      ],
    };
  });
  const unknownAmounts = plan.oneOffs.filter((o) => o.amountPence === null);
  return (
    <div className={styles.tables}>
      <div className={styles.tiles}>
        <Card><p className="muted">Planned, next 12 cycles</p><p className={styles.tileValue}><Amt value={plan.plannedTotalPence} /></p><p className={`muted ${styles.tileNote}`}>{plan.planCycles.length} cycles from {cycleById(plan.planCycles[0], 24).name}</p></Card>
        <Card>
          <p className="muted">Last 12 cycles, actual</p>
          <p className={styles.tileValue}><Amt value={plan.last12ActualPence} reason={plan.differenceUnknownReason ?? undefined} /></p>
          <p className={`muted ${styles.tileNote}`}>{plan.differencePence === null ? 'Not enough history to compare' : plan.differencePence >= 0 ? `${gbp(plan.differencePence)} under the plan` : `${gbp(-plan.differencePence)} over the plan`}</p>
        </Card>
        <Card>
          <p className="muted">One-offs landing in the year</p>
          <p className={styles.tileValue}>{plan.oneOffsAvailable ? <Amt value={s.unknownAmountCount ? null : s.knownTotalPence} reason="At least one one-off has no known amount." /> : <Money value={null} unknownReason="One-off data is not available yet." />}</p>
          <p className={`muted ${styles.tileNote}`}>
            {plan.oneOffsAvailable ? `${s.count} payment${s.count === 1 ? '' : 's'}, ${s.coveredCount} covered by pots${s.unknownCoverageCount ? `, ${s.unknownCoverageCount} coverage unknown` : ''}` : 'Unknown'}
          </p>
        </Card>
      </div>

      <Card as="section" aria-label="Next 12 cycles">
        <h2 className={styles.h2}>Next 12 cycles: what leaves the account</h2>
        <StackedColumns columns={columns} height={220} minWidth={520} />
        <div className={styles.legend}>
          <span><span className={styles.swatch} style={{ background: tokens.primary }} />Planned budget</span>
          <span><span className={styles.swatch} style={{ background: '#D98A2B' }} />One-off paid from its pot</span>
          <span><span className={styles.swatch} style={{ background: tokens.danger }} />One-off with no pot</span>
          {s.unknownCoverageCount ? <span><span className={styles.swatch} style={{ background: tokens.muted }} />Coverage unknown</span> : null}
        </div>
        {plan.oneOffs.length > 0 ? (
          <ul className={styles.list}>
            {plan.oneOffs.map((o) => (
              <li key={`${o.label}-${o.date}`}>
                {o.label}, {o.date}: {o.amountPence === null ? <Money value={null} unknownReason="The amount is not in the data." /> : gbp(o.amountPence)} ({o.coverage === 'covered' ? 'covered by a pot' : o.coverage === 'uncovered' ? 'no pot covers it' : 'coverage unknown'})
              </li>
            ))}
          </ul>
        ) : (
          <p className={`muted ${styles.note}`}>{plan.oneOffsAvailable ? 'No one-offs in the next 12 cycles.' : 'One-off data is not available yet, so none are marked.'}</p>
        )}
        {unknownAmounts.length ? <p className={`${styles.flag} ${styles.note}`}>{unknownAmounts.length} one-off{unknownAmounts.length === 1 ? ' has' : 's have'} no known amount and {unknownAmounts.length === 1 ? 'is' : 'are'} not drawn.</p> : null}
      </Card>

      <Card as="section" aria-label="Plan by category">
        <h2 className={styles.h2}>Plan by category</h2>
        <p className="muted" style={{ marginBottom: 10 }}>The year plan against what the last 12 cycles really cost. Red means the plan is tighter than recent history.</p>
        <Table minWidth={640} caption="Plan by category">
          <thead>
            <tr><th scope="col">Category</th><th scope="col">Bucket</th><th scope="col" data-num>Per cycle</th><th scope="col" data-num>Year plan</th><th scope="col" data-num>Last 12 actual</th><th scope="col" data-num>Difference</th></tr>
          </thead>
          <tbody>
            {plan.rows.map((r) => (
              <tr key={r.categoryId}>
                <th scope="row">{r.name}</th>
                <td>{r.bucket === 'fixed' ? 'Fixed' : r.bucket === 'flexible' ? 'Flexible' : 'Non-monthly'}</td>
                <td data-num><BudgetCell categoryId={r.categoryId} name={r.name} budgetPence={r.perCyclePence} source="plan" fixedScope="plan" /></td>
                <td data-num>{gbp(r.yearPence)}</td>
                <td data-num><Amt value={r.actualPence} reason={plan.differenceUnknownReason ?? undefined} /></td>
                <td data-num>{diffText(r.differencePence)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">Total</th><td /><td data-num /><td data-num>{gbp(plan.plannedTotalPence)}</td><td data-num><Amt value={plan.last12ActualPence} reason={plan.differenceUnknownReason ?? undefined} /></td><td data-num>{diffText(plan.differencePence)}</td></tr>
          </tfoot>
        </Table>
        <p className={`muted ${styles.note}`}>
          Uncategorised spending is in no category, so it is left out of the last 12 actual. Per cycle is the default; a cycle with its own budget is counted in the year plan.
        </p>
      </Card>
    </div>
  );
}
