import { formatGBP, type FormatGBPOptions, type Pence } from '@/lib/money';
import { UnknownValue } from './UnknownValue';

/**
 * Renders integer pence as GBP with tabular numerals. `null`/`undefined` renders as "Unknown" (binding rule 2):
 * a missing figure is never shown as £0.
 * `showPence={false}` rounds to whole pounds for display only (see formatGBP).
 */
export function Money({
  value, unknownReason, className, showPence = true, sign,
}: { value: Pence | null | undefined; unknownReason?: string; className?: string; showPence?: boolean; sign?: FormatGBPOptions['sign'] }) {
  if (value === null || value === undefined) return <UnknownValue reason={unknownReason} />;
  return <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>{formatGBP(value, { pence: showPence, sign })}</span>;
}
