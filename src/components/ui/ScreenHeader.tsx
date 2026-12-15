import type { ReactNode } from 'react';

/** Page title block used at the top of every screen. */
export function ScreenHeader({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div>
      <h1 style={{ fontSize: 28 }}>{title}</h1>
      {subtitle ? <p className="muted" style={{ marginTop: 4 }}>{subtitle}</p> : null}
    </div>
  );
}
