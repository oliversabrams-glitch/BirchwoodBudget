import { NotConfigured } from '@/components/shell/NotConfigured';
import { configState } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default function Page() {
  const state = configState();
  return <NotConfigured missing={state.mode === 'unconfigured' ? state.missing : []} />;
}
