import { Card, ScreenHeader } from '@/components/ui';

/** Placeholder: the owning lane replaces this screen. */
export default function SpendingScreen() {
  return (
    <div className="stack">
      <ScreenHeader title="Spending history" subtitle="Every transaction, categorised and sub-categorised." />
      <Card>
        <p className="muted">This screen has not been built yet.</p>
      </Card>
    </div>
  );
}
