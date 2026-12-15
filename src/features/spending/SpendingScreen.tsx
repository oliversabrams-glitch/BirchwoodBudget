import { Card, EmptyState, ScreenHeader } from '@/components/ui';
import { getDb } from '@/lib/db';
import { loadSpendingData } from './load';
import { SpendingView } from './SpendingView';

/** Spending history (spec screen 3): 12-cycle chart, selected-cycle breakdown, cycle x category heat grid. */
export default async function SpendingScreen({ category, cycle }: { category?: string; cycle?: string }) {
  const db = await getDb();
  const data = await loadSpendingData(db);
  const hasAny = data.history.categories.some((c) => c.totalPence !== 0);
  return (
    <div className="stack">
      <ScreenHeader
        title="Spending history"
        subtitle="Every transaction, categorised and sub-categorised. Pick a category to chart it; pick a column to open that cycle."
      />
      {hasAny ? (
        <SpendingView data={data} initialCategory={category ?? null} initialCycle={cycle ?? null} />
      ) : (
        <Card>
          <EmptyState title="No spending yet">Once a statement is imported and approved, its spending appears here, cycle by cycle.</EmptyState>
        </Card>
      )}
    </div>
  );
}
