import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { NotConfigured } from '@/components/shell/NotConfigured';
import AgentPanel from '@/features/agent/AgentPanel';
import { configState } from '@/lib/config';
import { getSetting } from '@/lib/data/settings';
import { latestPostedPeriodEnd } from '@/lib/data/statements';
import { getCurrentUser, getDb } from '@/lib/db';
import { formatDate } from '@/lib/format';

// Every screen reads the signed-in user's data: never prerender.
export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const state = configState();
  if (state.mode === 'unconfigured') return <NotConfigured missing={state.missing} />;
  if (state.mode === 'live' && !(await getCurrentUser())) redirect('/login');

  const db = await getDb();
  const [agentName, importedEnd] = await Promise.all([getSetting(db, 'agent_name'), latestPostedPeriodEnd(db)]);
  return (
    <AppShell
      demo={state.mode === 'demo'}
      importedTo={importedEnd ? formatDate(importedEnd) : null}
      agentName={agentName}
      canSignOut={state.mode === 'live'}
      agentPanel={<AgentPanel />}
    >
      {children}
    </AppShell>
  );
}
