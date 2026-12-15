import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getUser = vi.fn();
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser } }) }));

import { isPublicPath, updateSession } from './middleware';

const req = (path: string) => new NextRequest(new URL(path, 'http://localhost:3000'));
const ENV = { NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', DATABASE_URL: 'postgres://x' };

beforeEach(() => {
  getUser.mockReset();
  for (const k of ['DEMO_MODE', ...Object.keys(ENV)]) vi.stubEnv(k, '');
});
afterEach(() => vi.unstubAllEnvs());

describe('isPublicPath', () => {
  it('allows only /login, /auth/* and /not-configured', () => {
    for (const p of ['/login', '/auth/signout', '/auth/callback', '/not-configured']) expect(isPublicPath(p), p).toBe(true);
    for (const p of ['/', '/import', '/settings', '/loginx', '/authors', '/api/anything']) expect(isPublicPath(p), p).toBe(false);
  });
});

describe('updateSession', () => {
  it('demo mode lets everything through and never calls Supabase', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const res = await updateSession(req('/import'));
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });

  it('not configured: rewrites every route to /not-configured without calling Supabase', async () => {
    const res = await updateSession(req('/spending'));
    expect(res.headers.get('x-middleware-rewrite')).toContain('/not-configured');
    expect(getUser).not.toHaveBeenCalled();
    const login = await updateSession(req('/login'));
    expect(login.headers.get('x-middleware-rewrite')).toContain('/not-configured');
  });

  it('configured: redirects a signed-out visitor to /login from any protected route', async () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    getUser.mockResolvedValue({ data: { user: null } });
    for (const path of ['/', '/import', '/settings', '/query?x=1']) {
      const res = await updateSession(req(path));
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
    }
  });

  it('configured: lets a signed-out visitor reach /login and /auth/*', async () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    getUser.mockResolvedValue({ data: { user: null } });
    for (const path of ['/login', '/auth/signout']) {
      const res = await updateSession(req(path));
      expect(res.headers.get('location'), path).toBeNull();
    }
  });

  it('configured: lets a signed-in user through', async () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    const res = await updateSession(req('/budget'));
    expect(res.headers.get('location')).toBeNull();
    expect(getUser).toHaveBeenCalledTimes(1);
  });
});
