import { Card, ScreenHeader } from '@/components/ui';

/** Placeholder: the owning lane replaces this screen. */
export default function HomeScreen() {
  return (
    <div className="stack">
      <ScreenHeader title="Home" subtitle="Last closed cycle, safe to spend, and what is coming up." />
      <Card>
        <p className="muted">This screen has not been built yet.</p>
      </Card>
    </div>
  );
}
