import { tokens } from '@/styles/tokens';

/**
 * Donut like the Home hero. `percent` is display only (0-100+; the arc is clamped to a full circle).
 * Colours default to the dark hero panel.
 */
export function Ring({
  percent, label = 'of budget', size = 132, track = tokens.ringTrack, fill = tokens.ringFill, text = tokens.heroText, subText = tokens.heroMuted, ariaLabel,
}: {
  percent: number; label?: string; size?: number; track?: string; fill?: string; text?: string; subText?: string; ariaLabel?: string;
}) {
  const r = 52;
  const circ = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(100, percent));
  const dash = (shown / 100) * circ;
  const pct = Math.round(percent);
  return (
    <svg width={size} height={size} viewBox="0 0 132 132" role="img" aria-label={ariaLabel ?? `${pct}% ${label}`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke={track} strokeWidth="14" />
      <circle cx="66" cy="66" r={r} fill="none" stroke={fill} strokeWidth="14" strokeLinecap="round"
        strokeDasharray={`${dash.toFixed(1)} ${circ.toFixed(1)}`} transform="rotate(-90 66 66)" />
      <text x="66" y="63" textAnchor="middle" fill={text} fontSize="26" fontWeight="600" fontFamily="var(--font-heading), Space Grotesk, Inter, sans-serif">{pct}%</text>
      <text x="66" y="82" textAnchor="middle" fill={subText} fontSize="12" fontFamily="var(--font-body), Inter, sans-serif">{label}</text>
    </svg>
  );
}
