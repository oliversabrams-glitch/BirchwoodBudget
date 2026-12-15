import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_USER_ID } from '@/lib/demo/constants';
import { NotConfiguredError, getCurrentUser, getDb } from './index';

afterEach(() => vi.unstubAllEnvs());

describe('getDb', () => {
  it('demo mode: one process-wide seeded database bound to the fixed demo user', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const [a, b] = await Promise.all([getDb(), getDb()]);
    const n = await a.one<{ n: number }>("select count(*)::bigint as n from statements where status = 'posted'");
    expect(n.n).toBe(28);
    // same underlying database: a write through one handle is visible through the other
    await a.query("insert into tags (name) values ('shared-check')");
    expect(await b.query("select 1 from tags where name = 'shared-check'")).toHaveLength(1);
    expect(await a.one<{ u: string }>('select auth.uid()::text as u')).toEqual({ u: DEMO_USER_ID });
    expect(await getCurrentUser()).toEqual({ id: DEMO_USER_ID, email: null });
  });

  it('without demo mode and without Supabase env: a clear NotConfiguredError, no crash path', async () => {
    for (const k of ['DEMO_MODE', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'DATABASE_URL']) vi.stubEnv(k, '');
    await expect(getDb()).rejects.toThrow(NotConfiguredError);
    await expect(getDb()).rejects.toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
    expect(await getCurrentUser()).toBeNull();
  });
});
