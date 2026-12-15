import { redirect } from 'next/navigation';
import { NotConfigured } from '@/components/shell/NotConfigured';
import { Card } from '@/components/ui';
import { configState } from '@/lib/config';
import { getCurrentUser } from '@/lib/db';
import { LoginForm } from './LoginForm';
import styles from './login.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in | Birchwood Budget' };

export default async function LoginPage() {
  const state = configState();
  if (state.mode === 'demo') redirect('/');
  if (state.mode === 'unconfigured') return <NotConfigured missing={state.missing} />;
  if (await getCurrentUser()) redirect('/');
  return (
    <div className={styles.wrap}>
      <div className={styles.panel}>
        <div className={styles.brand}>
          <svg width="36" height="36" viewBox="0 0 28 28" aria-hidden="true">
            <rect width="28" height="28" rx="9" fill="#2E8B62" />
            <path d="M14 22V9M14 13l-4-4M14 16l4-4" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" />
          </svg>
          <span className={styles.brandName}>Birchwood Budget</span>
        </div>
        <Card>
          <h1 style={{ fontSize: 22, marginBottom: 14 }}>Sign in</h1>
          <LoginForm />
        </Card>
        <p className="muted">Private. Accounts are created in Supabase, not here.</p>
      </div>
    </div>
  );
}
