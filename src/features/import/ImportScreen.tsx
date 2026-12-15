import { Card, ScreenHeader } from '@/components/ui';

/** Placeholder: the owning lane replaces this screen. */
export default function ImportScreen() {
  return (
    <div className="stack">
      <ScreenHeader title="Import statements" subtitle="Nothing posts to the ledger until it ties to the statement and you approve it." />
      <Card>
        <p className="muted">This screen has not been built yet.</p>
      </Card>
    </div>
  );
}
