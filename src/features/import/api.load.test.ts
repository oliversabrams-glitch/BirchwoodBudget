import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The migration CLI imports `stageUpload` from `@/features/import/api` with plain tsx (outside Next). That module chain
 * must not depend on the Next runtime. The vitest alias stubs `server-only`, so this test also walks the real import
 * graph and fails if anything in it imports `server-only`, `next/*` or the request-bound `@/lib/db` entry.
 */
const SRC = path.resolve(import.meta.dirname, '../..');

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (existsSync(c)) return c;
  return null;
}

function graph(entry: string): { files: Set<string>; external: Set<string> } {
  const files = new Set<string>();
  const external = new Set<string>();
  const walk = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1] ?? m[2] ?? m[3];
      const next = resolveImport(file, spec);
      if (next) walk(next); else external.add(spec);
    }
  };
  walk(entry);
  return { files, external };
}

describe('@/features/import/api loads outside Next', () => {
  it('imports in plain vitest and exposes the contract', async () => {
    const api = await import('@/features/import/api');
    expect(typeof api.stageUpload).toBe('function');
    expect(typeof api.approveStatement).toBe('function');
  });

  it('its import graph has no server-only, Next runtime or request-bound db imports', () => {
    const { files, external } = graph(path.join(SRC, 'features/import/api.ts'));
    expect(files.size).toBeGreaterThan(5);
    const bad = [...external].filter((s) => s === 'server-only' || s === 'next' || s.startsWith('next/'));
    expect(bad).toEqual([]);
    const rel = [...files].map((f) => path.relative(SRC, f));
    expect(rel).not.toContain('lib/db/index.ts');
    expect(rel.some((f) => /Screen|actions|route/.test(f))).toBe(false);
  });
});
