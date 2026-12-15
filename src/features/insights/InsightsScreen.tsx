import Link from 'next/link';
import { Badge, Button, Card, EmptyState, Money, ScreenHeader, type BadgeTone } from '@/components/ui';
import { cycleById } from '@/lib/cycles';
import { getCycleStartDay } from '@/lib/data/cycle';
import { getDb } from '@/lib/db';
import { sumPence } from '@/lib/money';
import { computeInsights, listStoredPointers, type PointerKind } from './repo';
import styles from './insights.module.css';

const KIND: Record<PointerKind, { label: string; tone: BadgeTone }> = {
  over_budget: { label: 'Over budget', tone: 'red' },
  sub_price_rise: { label: 'Subscriptions', tone: 'amber' },
  sub_duplicate: { label: 'Subscriptions', tone: 'amber' },
  sub_new: { label: 'Subscriptions', tone: 'amber' },
  sub_charge_after_cancel: { label: 'Subscriptions', tone: 'red' },
};

/** Screen 8: savings pointers with the evidence behind each one. */
export default async function InsightsScreen() {
  const db = await getDb();
  await computeInsights(db);
  const [pointers, startDay] = [await listStoredPointers(db), await getCycleStartDay(db)];
  const total = sumPence(pointers.map((p) => p.annualSavingPence));
  return (
    <div className="stack">
      <ScreenHeader title="Insights" subtitle="Pointers found in 12 cycles of history. Each one shows the evidence behind it." />
      <Card tone="ok">
        <div className={styles.total}>
          <p className="muted">Savings pointed to so far</p>
          <p className={styles.totalFigure}><Money value={total} /></p>
          <p className="muted">What a year would have cost less if each pointer below had been acted on.</p>
        </div>
      </Card>
      {pointers.length === 0 ? (
        <Card><EmptyState title="Nothing to point out yet">Pointers appear when a category keeps going over budget or a subscription looks worth a second look.</EmptyState></Card>
      ) : null}
      {pointers.map((p) => (
        <Card key={p.id}>
          <div className={styles.pointer} id={p.id}>
            <div className={styles.text}>
              <Badge tone={KIND[p.kind].tone}>{KIND[p.kind].label}</Badge>
              <h2>{p.title}</h2>
              <p>{p.body}</p>
              {p.evidence.cycles ? (
                <div className={styles.cycles}>
                  {p.evidence.cycles.map((c) => (
                    <Link key={c.cycleId} href={`/query?category=${p.evidence.categoryId}&cycle=${c.cycleId}`}>
                      {cycleById(c.cycleId, startDay).name}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
            <div className={styles.side}>
              <p className={styles.figure}><Money value={p.annualSavingPence} /> a year</p>
              <Button href={p.href} variant="ghost">See the evidence</Button>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
