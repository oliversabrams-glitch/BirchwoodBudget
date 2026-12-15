import { Card } from '@/components/ui';
import { getDb } from '@/lib/db';
import { getSetting } from '@/lib/data/settings';

/**
 * PLACEHOLDER (Wave 0). Lane H replaces this with "Needs you" + Ask.
 * The assistant's name comes from the `agent_name` setting.
 */
export default async function AgentPanel() {
  const db = await getDb();
  const name = await getSetting(db, 'agent_name');
  return (
    <Card>
      <h2 style={{ fontSize: 17 }}>{name}</h2>
      <p className="muted" style={{ marginTop: 8 }}>{name} is not configured yet.</p>
    </Card>
  );
}
