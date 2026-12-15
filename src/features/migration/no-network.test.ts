import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const DIRS = [path.join(ROOT, 'src/features/migration'), path.join(ROOT, 'scripts/migrate')];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

// Built from pieces so this test file does not match itself.
const FORBIDDEN = [
  'fet' + 'ch(', 'google' + 'apis', 'gapi', 'sheets.google', 'node:ht' + 'tp', "from 'ht" + 'tp', 'https' + '://', 'http' + '://',
  'axi' + 'os', 'XMLHttp' + 'Request', 'node:ne' + 't', 'node:dns', 'WebSock' + 'et', 'supabase-js', '@supabase',
];

describe('migration tooling makes no network calls and has no Google Sheets code', () => {
  const sources = DIRS.flatMap(files).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('no-network.test.ts'));
  it('finds the sources it is supposed to check', () => expect(sources.length).toBeGreaterThan(8));
  for (const token of FORBIDDEN) {
    it(`contains no "${token}"`, () => {
      const hits = sources.filter((f) => readFileSync(f, 'utf8').includes(token));
      expect(hits.map((h) => path.relative(ROOT, h))).toEqual([]);
    });
  }
});
