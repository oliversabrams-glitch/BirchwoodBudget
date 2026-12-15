import { Badge, Button, Card, EmptyState, Money, ProgressBar, ScreenHeader } from '@/components/ui';
import { cycleById, todayIso } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getDb } from '@/lib/db';
import { formatGBP } from '@/lib/money';
import { addContributionAction, addOneOffAction, addPotAction, archiveOneOffAction, archivePotAction, planAction } from './actions';
import { getOneOffWarnings, getPotsSummary, getWatchList } from './api';
import { longDate } from './format';
import styles from './oneoffs.module.css';
import { listItems } from './repo';

export default async function PotsScreen({ error }: { error?: string }) {
  const db = await getDb();
  const asOf = todayIso();
  const startDay = await getCycleStartDay(db);
  const [summary, warnings, watch, items] = await Promise.all([
    getPotsSummary(db, asOf), getOneOffWarnings(db, asOf), getWatchList(db, asOf), listItems(db),
  ]);
  return (
    <div className="stack">
      <ScreenHeader title="One-offs" subtitle="Each pot works out what to set aside per cycle so the money is there on the day." />
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}

      {warnings.map((w) => (
        <Card key={`${w.oneOffId}|${w.cycleId}`} tone={w.planned || w.covered ? 'ok' : 'warn'} aria-label={`Warning: ${w.name}`}>
          <div className="stack">
            <div>
              <Badge tone={w.covered ? 'green' : 'red'}>{w.covered ? 'One-off coming, covered' : 'One-off coming, not covered'}</Badge>
              <h2 style={{ fontSize: 18, marginTop: 8 }}>{w.name} · {formatGBP(w.amountPence)} due {longDate(w.dueOn)}</h2>
            </div>
            {w.covered ? (
              <p>The pot holds {formatGBP(w.savedPence)} and is on track to cover it.</p>
            ) : (
              <p>
                {w.savedPence > 0 ? `The pot holds ${formatGBP(w.savedPence)}` : 'There is no pot for this'}, so {w.shortfallPence === null ? 'an unknown amount' : formatGBP(w.shortfallPence)} would come from {cycleById(w.cycleId, startDay).name}.{' '}
                {w.flexibleBeforePence === null
                  ? 'That cycle’s flexible budget is not set, so the reduced figure is unknown.'
                  : <>That cycle’s flexible budget would drop from <Money value={w.flexibleBeforePence} /> to <Money value={w.flexibleAfterPence} />.</>}
              </p>
            )}
            {w.planned ? (
              <p role="status" style={{ fontWeight: 600, color: 'var(--primary-hover)' }}>
                {cycleById(w.cycleId, startDay).name} is planned around {w.name}
                {w.flexibleAfterPence !== null ? `: flexible set to ${formatGBP(w.flexibleAfterPence)} for that cycle only.` : ' for that cycle only.'}
              </p>
            ) : !w.covered ? (
              <form action={planAction}>
                <input type="hidden" name="oneOffId" value={w.oneOffId} />
                <input type="hidden" name="cycleId" value={w.cycleId} />
                <Button type="submit">Plan {cycleById(w.cycleId, startDay).name} around it</Button>
              </form>
            ) : null}
          </div>
        </Card>
      ))}

      <Card>
        <div className="stack">
          <h2 style={{ fontSize: 17 }}>Watch list: next 3 cycles</h2>
          <p className="muted">Birch warns you ahead of time, on Home, and says whether the pot covers it.</p>
          {watch.map((row) => (
            row.items.length === 0 ? (
              <div key={row.cycleId} className={styles.row}>
                <div className={styles.rowMain}><p style={{ fontWeight: 600 }}>Nothing due</p><p className="muted">{row.cycleName} cycle</p></div>
                <Badge>Clear</Badge>
              </div>
            ) : row.items.map((i) => (
              <div key={i.oneOffId} className={styles.row}>
                <div className={styles.rowMain}>
                  <p style={{ fontWeight: 600 }}>{i.name} · {formatGBP(i.amountPence)}</p>
                  <p className="muted">{row.cycleName} cycle, due {longDate(i.dueOn)}{i.hasPot ? '' : ' · no pot'}</p>
                </div>
                {i.covered ? <Badge tone="green">Covered by its pot</Badge> : <Badge tone="red">{formatGBP(i.shortfallPence)} not covered</Badge>}
              </div>
            ))
          ))}
        </div>
      </Card>

      {summary.pots.length === 0 && items.length === 0 ? (
        <EmptyState title="No one-offs yet">Add a pot below to see what to set aside each cycle.</EmptyState>
      ) : null}

      <div className={styles.grid}>
        {summary.pots.map((p) => (
          <Card key={p.id}>
            <div className="stack">
              <h2 style={{ fontSize: 17 }}>{p.name}</h2>
              <p className="muted">Due {longDate(p.dueOn)} · target {formatGBP(p.targetPence)}</p>
              <p className={styles.big}>
                {p.remainingPence === 0 ? 'Fully saved' : p.dueNow ? `Due now: ${formatGBP(p.perCyclePence)}` : `${formatGBP(p.perCyclePence)} a cycle`}
              </p>
              <ProgressBar value={p.savedPence} max={p.targetPence} label={`${p.name} saved`} />
              <p className="muted">{formatGBP(p.savedPence)} of {formatGBP(p.targetPence)} saved ({p.percentSaved}%){p.dueNow || p.remainingPence === 0 ? '' : ` · ${p.cyclesLeft} ${p.cyclesLeft === 1 ? 'cycle' : 'cycles'} left`}</p>
              {p.coveredNote ? <p className="muted">{p.coveredNote}</p> : null}
              <form action={addContributionAction} className={styles.inline}>
                <input type="hidden" name="potId" value={p.id} />
                <div className={styles.field}>
                  <label htmlFor={`c-${p.id}`}>Add to this cycle (£)</label>
                  <input id={`c-${p.id}`} name="amount" inputMode="decimal" className={styles.input} />
                </div>
                <Button type="submit" variant="ghost">Add</Button>
              </form>
              <form action={archivePotAction}>
                <input type="hidden" name="id" value={p.id} />
                <Button type="submit" variant="ghost">Archive pot</Button>
              </form>
            </div>
          </Card>
        ))}
      </div>
      <p className="muted">Total set aside per cycle: <Money value={summary.intoPotsPerCyclePence} />. Per-cycle amounts are rounded up to the whole penny so the target is met.</p>

      {items.length > 0 ? (
        <Card>
          <div className="stack">
            <h2 style={{ fontSize: 17 }}>One-offs with no pot</h2>
            {items.map((i) => (
              <div key={i.id} className={styles.row}>
                <div className={styles.rowMain}><p style={{ fontWeight: 600 }}>{i.name} · {formatGBP(i.amountPence)}</p><p className="muted">Due {longDate(i.dueOn)}</p></div>
                <form action={archiveOneOffAction}><input type="hidden" name="id" value={i.id} /><Button type="submit" variant="ghost">Archive</Button></form>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <Card>
        <details className={styles.details}>
          <summary>Add a pot</summary>
          <form action={addPotAction} className={styles.form}>
            <div className={styles.field}><label htmlFor="pot-name">Name</label><input id="pot-name" name="name" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="pot-target">Target (£)</label><input id="pot-target" name="target" inputMode="decimal" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="pot-due">Due date</label><input id="pot-due" name="dueOn" type="date" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="pot-saved">Saved so far (£, optional)</label><input id="pot-saved" name="saved" inputMode="decimal" className={styles.input} /></div>
            <Button type="submit">Add pot</Button>
          </form>
        </details>
        <details className={styles.details}>
          <summary>Add a one-off with no pot</summary>
          <form action={addOneOffAction} className={styles.form}>
            <div className={styles.field}><label htmlFor="oo-name">Name</label><input id="oo-name" name="name" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="oo-amount">Amount (£)</label><input id="oo-amount" name="amount" inputMode="decimal" className={styles.input} required /></div>
            <div className={styles.field}><label htmlFor="oo-due">Due date</label><input id="oo-due" name="dueOn" type="date" className={styles.input} required /></div>
            <Button type="submit">Add one-off</Button>
          </form>
        </details>
      </Card>
    </div>
  );
}
