'use client';
import { useMemo, useState } from 'react';
import { Card, Money, StackedColumns, Table, type Column } from '@/components/ui';
import { formatGBP, type Pence } from '@/lib/money';
import type { SpendingData } from './load';
import {
  averagePence, compareToAverage, heatLevel, HISTORY_CYCLES, sharePercent, type SpendCategory,
} from './spend';
import styles from './spending.module.css';

const BUCKET_COLOUR = {
  fixed: 'var(--bucket-fixed)', non_monthly: 'var(--bucket-non-monthly)', flexible: 'var(--bucket-flexible)', uncategorised: 'var(--bucket-muted)',
} as const;
const BUCKET_LABEL = { fixed: 'Fixed', non_monthly: 'Non-monthly', flexible: 'Flexible', uncategorised: 'Uncategorised' } as const;
const SUB_COLOURS = ['var(--sub-1)', 'var(--sub-2)', 'var(--sub-3)', 'var(--sub-4)'];
const subColour = (i: number) => SUB_COLOURS[i] ?? 'var(--bucket-muted)';
const ALL = 'all';
const UNCAT = 'uncategorised';
const catKey = (c: SpendCategory) => c.id ?? UNCAT;
/** Chart heights are display only: a net-negative segment (refunds above spend) is drawn as nothing. */
const h = (v: Pence) => Math.max(0, v);
const monthOf = (name: string) => name.split(' ')[0];

export function SpendingView({
  data, initialCategory, initialCycle,
}: { data: SpendingData; initialCategory: string | null; initialCycle: string | null }) {
  const { history } = data;
  const cycles = history.cycles;
  const [sel, setSel] = useState<string>(
    initialCategory && history.categories.some((c) => catKey(c) === initialCategory) ? initialCategory : ALL,
  );
  const [cycleId, setCycleId] = useState<string>(
    initialCycle && cycles.some((c) => c.id === initialCycle) ? initialCycle : cycles[cycles.length - 1].id,
  );
  const [openDetail, setOpenDetail] = useState<Record<string, boolean>>({});
  const [openGrid, setOpenGrid] = useState<Record<string, boolean>>({});
  const ci = cycles.findIndex((c) => c.id === cycleId);
  const selCat = sel === ALL ? null : (history.categories.find((c) => catKey(c) === sel) ?? null);

  const hasUncategorised = history.bucketTotals.uncategorised.some((v) => v !== 0);
  const chart = useMemo(() => {
    const columns: Column[] = cycles.map((c, i) => {
      const segments = selCat
        ? selCat.subs.length > 0
          ? selCat.subs.map((s, k) => ({ value: h(s.perCycle[i]), color: subColour(k), label: s.name }))
          : [{ value: h(selCat.perCycle[i]), color: BUCKET_COLOUR.flexible, label: selCat.name }]
        : (['fixed', 'non_monthly', 'flexible', 'uncategorised'] as const).filter((b) => b !== 'uncategorised' || hasUncategorised).map((b) => ({
            value: h(history.bucketTotals[b][i]), color: BUCKET_COLOUR[b], label: BUCKET_LABEL[b],
          }));
      const total = selCat ? selCat.perCycle[i] : history.cycleTotals[i];
      return { id: c.id, label: monthOf(c.name), segments, ariaLabel: `${c.name} cycle, ${formatGBP(total)}` };
    });
    const series = selCat ? selCat.perCycle : history.cycleTotals;
    const legend = selCat
      ? selCat.subs.length > 0 ? selCat.subs.map((s, k) => ({ label: s.name, color: subColour(k) })) : [{ label: selCat.name, color: BUCKET_COLOUR.flexible }]
      : (['fixed', 'non_monthly', 'flexible', 'uncategorised'] as const)
          .filter((b) => b !== 'uncategorised' || history.bucketTotals.uncategorised.some((v) => v !== 0))
          .map((b) => ({ label: BUCKET_LABEL[b], color: BUCKET_COLOUR[b] }));
    return { columns, series, legend };
  }, [cycles, history, selCat, hasUncategorised]);

  // Budget line: the selected cycle's effective budget. For "All", the sum of the budgets that exist.
  const budget = useMemo(() => {
    const cats = selCat ? [selCat] : history.categories.filter((c) => c.id !== null);
    const found = cats.map((c) => (c.id ? data.budgets[c.id]?.[ci] ?? null : null));
    const have = found.filter((v): v is Pence => v !== null);
    const missing = found.length - have.length;
    return { value: have.length ? have.reduce((a, b) => a + b, 0) : null, missing, total: found.length };
  }, [selCat, history.categories, data.budgets, ci]);

  const seriesTotal = chart.series.reduce((a, b) => a + b, 0);
  const cycle = cycles[ci];
  const maxInCycle = Math.max(1, ...history.categories.map((c) => c.perCycle[ci]));
  const gridTotal = history.cycleTotals.reduce((a, b) => a + b, 0);

  return (
    <>
      <Card>
        <div className={styles.panel}>
          <div className={styles.chips} role="group" aria-label="Category">
            {[{ key: ALL, label: 'All spending' }, ...history.categories.map((c) => ({ key: catKey(c), label: c.name }))].map((o) => (
              <button key={o.key} type="button" className={`${styles.chip} ${sel === o.key ? styles.chipOn : ''}`} aria-pressed={sel === o.key} onClick={() => setSel(o.key)}>
                {o.label}
              </button>
            ))}
          </div>
          <p className={styles.title}>
            {selCat ? selCat.name : 'All spending'} · {formatGBP(seriesTotal)} over {HISTORY_CYCLES} cycles, {formatGBP(averagePence(seriesTotal))} a cycle on average
          </p>
          <StackedColumns
            columns={chart.columns}
            selectedId={cycleId}
            onSelect={setCycleId}
            budgetLine={budget.value !== null ? { value: budget.value, label: `Budget ${formatGBP(budget.value)} a cycle` } : undefined}
          />
          <div className={styles.legend}>
            {chart.legend.map((l) => (
              <span key={l.label}><span className={styles.swatch} style={{ background: l.color }} />{l.label}</span>
            ))}
            {budget.value !== null ? (
              <span><span className={styles.swatchLine} />
                {selCat ? `Budget ${formatGBP(budget.value)} a cycle` : `Total budget ${formatGBP(budget.value)} a cycle`}
              </span>
            ) : null}
          </div>
          {budget.value === null ? (
            <p className="muted">No budget set{selCat ? ` for ${selCat.name}` : ''}, so there is no budget line.</p>
          ) : !selCat && budget.missing > 0 ? (
            <p className="muted">{budget.missing} of {budget.total} categories have no budget set; the line covers the rest.</p>
          ) : null}
          {data.uncategorisedInflow.count > 0 ? (
            <p className="muted">
              {data.uncategorisedInflow.count} uncategorised money-in transaction{data.uncategorisedInflow.count === 1 ? '' : 's'} ({formatGBP(data.uncategorisedInflow.pence)}) {data.uncategorisedInflow.count === 1 ? 'is' : 'are'} not counted as spend.
            </p>
          ) : null}
        </div>
      </Card>

      <Card>
        <div className={styles.panel}>
          <h2 className={styles.h2}>{cycle.name} cycle by category · {formatGBP(history.cycleTotals[ci])} in total</h2>
          {history.categories.map((c) => {
            const key = catKey(c);
            const v = c.perCycle[ci];
            const cmp = compareToAverage(v, c.totalPence);
            const open = !!openDetail[key];
            const canOpen = c.subs.length > 0;
            const tone = cmp.standing === 'above' ? styles.above : cmp.standing === 'below' ? styles.below : styles.neutral;
            const note =
              cmp.standing === 'unknown' ? 'No average to compare with'
                : cmp.standing === 'in_line' ? `In line (${cmp.diffPence! >= 0 ? '+' : '−'}${formatGBP(Math.abs(cmp.diffPence!))})`
                : `${cmp.percent! > 0 ? '+' : '−'}${Math.abs(cmp.percent!)}% vs average (${cmp.diffPence! > 0 ? '+' : '−'}${formatGBP(Math.abs(cmp.diffPence!))})`;
            const barColour = cmp.standing === 'above' ? 'var(--orange)' : c.bucket === 'flexible' ? 'var(--bucket-flexible)' : c.bucket === null ? 'var(--bucket-muted)' : 'var(--bucket-fixed)';
            return (
              <div key={key} className={styles.detail}>
                <div className={styles.detailRow}>
                  <span className={styles.name}>{c.name}</span>
                  <span className={styles.bar}><span className={styles.barFill} style={{ width: `${Math.round((h(v) / maxInCycle) * 100)}%`, background: barColour }} /></span>
                  <span className={styles.amt}><Money value={v} /></span>
                  <span className={`${styles.note} ${tone}`}>{note}</span>
                  {canOpen ? (
                    <button type="button" className={styles.toggle} aria-expanded={open} onClick={() => setOpenDetail({ ...openDetail, [key]: !open })}>
                      {open ? 'Hide' : 'Break down'}
                    </button>
                  ) : <span className={styles.spacer} />}
                </div>
                {open ? (
                  <div className={styles.subs}>
                    {c.subs.map((s, k) => {
                      const sv = s.perCycle[ci];
                      const share = sharePercent(sv, v);
                      return (
                        <div key={s.id ?? 'none'} className={styles.subRow}>
                          <span className={styles.subName}>{s.name}</span>
                          <span className={styles.subBar}><span className={styles.barFill} style={{ width: `${share === null ? 0 : Math.min(100, Math.max(0, share))}%`, background: subColour(k) }} /></span>
                          <span className={styles.subAmt}><Money value={sv} /></span>
                          <span className={`muted ${styles.subShare}`}>{share === null ? '' : `${share}%`}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
          <p className="muted">Compared with each category&apos;s own {HISTORY_CYCLES}-cycle average. Larger categories open into sub-categories.</p>
        </div>
      </Card>

      <Card>
        <h2 className={styles.h2}>Every cycle, every category</h2>
        <p className="muted" style={{ margin: '4px 0 10px' }}>Warm cells ran above that category&apos;s average, cool cells below.</p>
        <Table minWidth={940} caption="Spending by cycle and category">
          <thead>
            <tr>
              <th scope="col">Category</th>
              {cycles.map((c) => <th key={c.id} scope="col" data-num>{monthOf(c.name)}</th>)}
              <th scope="col" data-num>{HISTORY_CYCLES} cycles</th>
            </tr>
          </thead>
          <tbody>
            {history.categories.map((c) => {
              const key = catKey(c);
              const open = !!openGrid[key];
              return [
                <tr key={key} className={styles.grid}>
                  <th scope="row">
                    {c.subs.length > 0 ? (
                      <button type="button" className={styles.gridBtn} aria-expanded={open} onClick={() => setOpenGrid({ ...openGrid, [key]: !open })}>
                        <span aria-hidden="true">{open ? '▾' : '▸'}</span>{c.name}
                      </button>
                    ) : c.name}
                  </th>
                  {c.perCycle.map((v, i) => (
                    <td key={i} data-num className={styles[`heat-${heatLevel(v, c.totalPence)}`]}><Money value={v} showPence={false} /></td>
                  ))}
                  <td data-num className={styles.gridTotal}><Money value={c.totalPence} showPence={false} /></td>
                </tr>,
                ...(open
                  ? c.subs.map((s) => (
                      <tr key={`${key}/${s.id ?? 'none'}`} className={styles.grid}>
                        <th scope="row" className={styles.gridSub}>{s.name}</th>
                        {s.perCycle.map((v, i) => (
                          <td key={i} data-num className={styles[`heat-${heatLevel(v, s.totalPence)}`]}><Money value={v} showPence={false} /></td>
                        ))}
                        <td data-num className={styles.gridTotal}><Money value={s.totalPence} showPence={false} /></td>
                      </tr>
                    ))
                  : []),
              ];
            })}
          </tbody>
          <tfoot>
            <tr className={styles.grid}>
              <th scope="row">All spending</th>
              {history.cycleTotals.map((v, i) => <td key={i} data-num><Money value={v} showPence={false} /></td>)}
              <td data-num><Money value={gridTotal} showPence={false} /></td>
            </tr>
          </tfoot>
        </Table>
      </Card>
    </>
  );
}
