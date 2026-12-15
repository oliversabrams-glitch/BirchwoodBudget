import { Card, ScreenHeader } from '@/components/ui';

/** Placeholder: the owning lane replaces this screen. */
export default function PotsScreen() {
  return (
    <div className="stack">
      <ScreenHeader title="One-offs" subtitle="Each pot works out what to set aside per cycle so the money is there on the day." />
      <Card>
        <p className="muted">This screen has not been built yet.</p>
      </Card>
    </div>
  );
}
