import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Badge, Button, Card, EmptyState, Money, ProgressBar, Ring, StackedColumns, Table, Tabs, UnknownValue } from './index';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('Money', () => {
  it('renders integer pence as GBP', () => {
    expect(html(<Money value={123456} />)).toContain('£1,234.56');
    expect(html(<Money value={-1230} />)).toContain('−£12.30');
    expect(html(<Money value={1250} />)).toContain('£12.50');
    expect(html(<Money value={1250} showPence={false} />)).toContain('£13');
  });
  it('renders a missing figure as Unknown with a reason, never as £0 (rule 2)', () => {
    const out = html(<Money value={null} unknownReason="No statement imported yet" />);
    expect(out).toContain('Unknown');
    expect(out).toContain('No statement imported yet');
    expect(out).not.toContain('£0');
    expect(html(<Money value={undefined} />)).toContain('Unknown');
  });
  it('shows zero as £0.00 (zero is a real value, not unknown)', () => {
    expect(html(<Money value={0} />)).toContain('£0.00');
  });
  it('rejects a float', () => {
    expect(() => html(<Money value={12.5} />)).toThrow();
  });
});

describe('UnknownValue', () => {
  it('carries a tooltip and a screen-reader reason', () => {
    const out = html(<UnknownValue reason="Rate not on the agreement" />);
    expect(out).toContain('title="Rate not on the agreement"');
    expect(out).toContain('Unknown');
  });
});

describe('ProgressBar', () => {
  it('clamps to 0-100 and handles a zero max', () => {
    expect(html(<ProgressBar value={150} max={100} />)).toContain('aria-valuenow="100"');
    expect(html(<ProgressBar value={-5} max={100} />)).toContain('aria-valuenow="0"');
    expect(html(<ProgressBar value={5} max={0} />)).toContain('aria-valuenow="0"');
    expect(html(<ProgressBar value={1} max={4} />)).toContain('aria-valuenow="25"');
  });
});

describe('Ring', () => {
  it('shows the true percentage but caps the arc at a full circle', () => {
    const out = html(<Ring percent={120} />);
    expect(out).toContain('120%');
    const circ = 2 * Math.PI * 52;
    expect(out).toContain(`stroke-dasharray="${circ.toFixed(1)} ${circ.toFixed(1)}"`);
    expect(html(<Ring percent={96} />)).toContain('aria-label="96% of budget"');
  });
});

describe('StackedColumns', () => {
  const columns = [
    { id: '2026-10', label: 'Oct', ariaLabel: 'Oct cycle, £100.00', segments: [{ value: 60, color: '#111', label: 'A' }, { value: 40, color: '#222', label: 'B' }] },
    { id: '2026-11', label: 'Nov', ariaLabel: 'Nov cycle, £50.00', segments: [{ value: 50, color: '#111', label: 'A' }] },
  ];
  it('renders one labelled button per column when selectable, scaled to the tallest', () => {
    const out = html(<StackedColumns columns={columns} onSelect={() => {}} selectedId="2026-11" height={220} />);
    expect(out.match(/<button/g)).toHaveLength(2);
    expect(out).toContain('aria-label="Oct cycle, £100.00"');
    expect(out).toContain('aria-pressed="true"');
    expect(out).toContain('height:120px'); // 60 of 100 in a 200px plot
    expect(out).toContain('height:80px');
  });
  it('draws the budget line and lets it set the scale', () => {
    const out = html(<StackedColumns columns={columns} budgetLine={{ value: 200, label: 'Budget' }} onSelect={() => {}} height={220} />);
    expect(out).toContain('title="Budget"');
    expect(out).toContain('height:60px'); // 60 of 200 in a 200px plot
  });
  it('is not interactive without onSelect and exposes images with labels', () => {
    const out = html(<StackedColumns columns={columns} />);
    expect(out).not.toContain('<button');
    expect(out.match(/role="img"/g)).toHaveLength(2);
  });
  it('copes with empty data', () => {
    expect(() => html(<StackedColumns columns={[]} />)).not.toThrow();
  });
});

describe('Table, Tabs, Button, Card, Badge, EmptyState', () => {
  it('wraps the table in a keyboard-focusable horizontal scroll region', () => {
    const out = html(<Table caption="Ledger"><tbody><tr><td>x</td></tr></tbody></Table>);
    expect(out).toContain('role="region"');
    expect(out).toContain('tabindex="0"');
    expect(out).toContain('min-width:520px');
  });
  it('Tabs marks the selected option', () => {
    const out = html(<Tabs label="View" value="year" onChange={() => {}} options={[{ value: 'cycle', label: 'Cycle' }, { value: 'year', label: 'Year' }]} />);
    expect(out).toMatch(/aria-selected="true"[^>]*>Year/);
    expect(out).toMatch(/aria-selected="false"[^>]*>Cycle/);
  });
  it('Button renders a link when given href', () => {
    expect(html(<Button href="/import">Go</Button>)).toContain('<a ');
    expect(html(<Button>Go</Button>)).toContain('<button');
    expect(html(<Button variant="ghost">Go</Button>)).toContain('Go');
  });
  it('Card, Badge and EmptyState render their content', () => {
    expect(html(<Card tone="warn">hello</Card>)).toContain('hello');
    expect(html(<Badge tone="amber">Sample data</Badge>)).toContain('Sample data');
    expect(html(<EmptyState title="Nothing yet">Import a statement.</EmptyState>)).toContain('Import a statement.');
  });
});
