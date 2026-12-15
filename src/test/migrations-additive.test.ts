/**
 * Binding rule 4: migrations are additive-only. No drops, no renames, no type changes, no truncation,
 * no deletes of data. This is a deliberately simple textual guard, not a SQL parser:
 *  - comments are stripped first;
 *  - dollar-quoted bodies ($$ ... $$ / $tag$ ... $tag$) are removed first, because function and trigger bodies may
 *    legitimately contain statements such as "delete from" (they run later, they are not migration steps).
 *    DDL inside a DO block therefore needs to be reviewed by a human; this test cannot see into it.
 * It fails on: DROP <anything>, RENAME, ALTER ... TYPE, TRUNCATE, DELETE FROM.
 */
import { describe, expect, it } from 'vitest';
import { loadMigrations } from '@/lib/db/migrations';

export function stripForScan(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/(\$[A-Za-z_]*\$)[\s\S]*?\1/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

export const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: 'DROP', re: /\bdrop\s+(table|column|index|constraint|schema|view|function|trigger|policy|type|extension|role|sequence|database|materialized)\b/i },
  { name: 'RENAME', re: /\brename\b/i },
  { name: 'ALTER ... TYPE', re: /\balter\s+(table|column)\b[^;]*\b(alter\s+(column\s+)?\S+\s+)?(set\s+data\s+)?type\b/i },
  { name: 'TRUNCATE', re: /\btruncate\b/i },
  { name: 'DELETE FROM', re: /\bdelete\s+from\b/i },
];

describe('migrations are additive only (binding rule 4)', () => {
  const migrations = loadMigrations();

  it('finds the Wave 0 migrations in order', () => {
    expect(migrations.length).toBeGreaterThanOrEqual(5);
    const names = migrations.map((m) => m.name);
    expect(names).toEqual([...names].sort());
    for (const n of names) expect(n).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
  });

  for (const m of migrations) {
    it(`${m.name} contains no destructive statements`, () => {
      const scan = stripForScan(m.sql);
      for (const f of FORBIDDEN) {
        expect(scan, `${m.name}: forbidden ${f.name}`).not.toMatch(f.re);
      }
    });
  }

  it('the scanner itself catches each forbidden form (so a pass means something)', () => {
    const bad = [
      'drop table accounts;', 'alter table accounts drop column name;', 'alter table accounts rename to x;',
      'alter table accounts rename column a to b;', 'alter table t alter column c type text;',
      'alter table t alter column c set data type text;', 'truncate accounts;', 'delete from accounts;',
      'DROP POLICY x on y;',
    ];
    for (const sql of bad) {
      const scan = stripForScan(sql);
      expect(FORBIDDEN.some((f) => f.re.test(scan)), sql).toBe(true);
    }
    // function bodies and comments are exempt
    const ok = stripForScan("-- drop table x\ncreate function f() returns void language sql as $$ delete from t $$;");
    expect(FORBIDDEN.some((f) => f.re.test(ok))).toBe(false);
  });
});
