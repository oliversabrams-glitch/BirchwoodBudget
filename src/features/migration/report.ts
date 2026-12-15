/** Shared result shapes. Reports hold counts and line numbers only, never row contents. */

export type Skips = Record<string, number[]>;

export interface ImportReport {
  /** Set when the whole file is refused (nothing is written). */
  rejected: string | null;
  /** What was (or would be) written, by table/kind. */
  writes: Record<string, number>;
  /** Rows not imported, by reason code, with 1-based file line numbers (no contents). */
  skips: Skips;
  /** Notes about things deliberately ignored (e.g. unknown fields), counts only. */
  notes: string[];
}

export function emptyReport(): ImportReport {
  return { rejected: null, writes: {}, skips: {}, notes: [] };
}

export function skip(report: ImportReport, reason: string, line: number): void {
  (report.skips[reason] ??= []).push(line);
}

export function reject(message: string): ImportReport {
  return { ...emptyReport(), rejected: message };
}

export function formatReport(title: string, report: ImportReport, applied: boolean): string {
  const out: string[] = [`${title} (${applied ? 'APPLIED' : 'DRY RUN, nothing written'})`];
  if (report.rejected) {
    out.push(`  REJECTED: ${report.rejected}`, '  Nothing was written.');
    return out.join('\n');
  }
  const verb = applied ? 'written' : 'would write';
  const w = Object.entries(report.writes);
  if (w.length === 0) out.push(`  ${verb}: nothing`);
  for (const [k, n] of w) out.push(`  ${verb} ${k}: ${n}`);
  for (const [reason, lines] of Object.entries(report.skips)) {
    const shown = lines.slice(0, 20).join(', ');
    out.push(`  skipped ${reason}: ${lines.length} (lines ${shown}${lines.length > 20 ? ', ...' : ''})`);
  }
  for (const n of report.notes) out.push(`  note: ${n}`);
  return out.join('\n');
}

export const totalSkips = (r: ImportReport): number => Object.values(r.skips).reduce((s, l) => s + l.length, 0);
