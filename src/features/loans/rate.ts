/** Percent text such as "7.9", "7.90%" or "0" to basis points, integer maths only. Blank = unknown (null), never a guess. */
export function parseRateBp(raw: string): number | null {
  const t = raw.trim().replace(/%$/, '').trim();
  if (t === '') return null;
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) throw new Error('Rate: enter a percentage like 7.9, or leave it blank if unknown');
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}
