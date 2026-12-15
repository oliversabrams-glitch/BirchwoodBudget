'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui';
import { NAV_ITEMS, SECONDARY_ITEMS } from './nav';
import styles from './AppShell.module.css';

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

function NavIcon({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/**
 * The app frame: top row, dark sidebar, content, agent panel slot.
 * Wide screens: sidebar | content | agent panel. Phone (<= 820px): top row, a horizontally scrollable nav,
 * content, then the agent panel stacked below. Nothing overflows horizontally.
 */
export function AppShell({
  demo, importedTo, agentName, canSignOut, agentPanel, children,
}: {
  demo: boolean;
  /** Pre-formatted date of the latest posted statement, or null when nothing has been imported. */
  importedTo: string | null;
  agentName: string;
  canSignOut: boolean;
  agentPanel: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [agentOpen, setAgentOpen] = useState(true);
  return (
    <div className={styles.frame}>
      <div className={styles.top}>
        {demo ? <span className={styles.sample}>Sample data</span> : null}
        <Badge tone="green">{importedTo ? `Statements imported to ${importedTo}` : 'No statements yet'}</Badge>
        <button type="button" className={styles.agentButton} aria-expanded={agentOpen} onClick={() => setAgentOpen((o) => !o)}>
          {agentOpen ? `Hide ${agentName}` : `Ask ${agentName}`}
        </button>
        {canSignOut ? (
          <form action="/auth/signout" method="post">
            <button type="submit" className={styles.signOut}>Sign out</button>
          </form>
        ) : null}
      </div>

      <nav aria-label="Sections" className={styles.nav}>
        <div className={styles.brand}>
          <svg width="30" height="30" viewBox="0 0 28 28" aria-hidden="true">
            <rect width="28" height="28" rx="9" fill="#2E8B62" />
            <path d="M14 22V9M14 13l-4-4M14 16l4-4" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" />
          </svg>
          <span className={styles.brandName}>Birchwood</span>
        </div>
        {NAV_ITEMS.map((n) => (
          <Link key={n.href} href={n.href} className={`${styles.item} ${isActive(pathname, n.href) ? styles.active : ''}`} aria-current={isActive(pathname, n.href) ? 'page' : undefined}>
            <NavIcon d={n.icon} />
            {n.label}
          </Link>
        ))}
        {SECONDARY_ITEMS.map((n) => (
          <Link key={n.href} href={n.href} className={`${styles.item} ${styles.small} ${isActive(pathname, n.href) ? styles.active : ''}`} aria-current={isActive(pathname, n.href) ? 'page' : undefined}>
            <NavIcon d={n.icon} />
            {n.label}
          </Link>
        ))}
      </nav>

      <main className={styles.main}>{children}</main>

      {agentOpen ? <aside aria-label={`${agentName}, the assistant`} className={styles.agent}>{agentPanel}</aside> : null}
    </div>
  );
}
