import { Card } from '@/components/ui';

/** Shown instead of the app when the environment has no database/auth configured (no crash). */
export function NotConfigured({ missing }: { missing: string[] }) {
  return (
    <main style={{ maxWidth: 560, margin: '10vh auto', padding: 20 }}>
      <Card>
        <h1 style={{ fontSize: 24 }}>Not configured</h1>
        <p style={{ marginTop: 8 }}>
          Birchwood Budget needs a database and sign-in before it can show anything. These environment variables are missing:
        </p>
        <ul>
          {missing.map((m) => (
            <li key={m}><code>{m}</code></li>
          ))}
        </ul>
        <p className="muted">
          See <code>.env.example</code>. To look around with sample data instead, start the app with <code>DEMO_MODE=1</code> (<code>pnpm demo</code>).
        </p>
      </Card>
    </main>
  );
}
