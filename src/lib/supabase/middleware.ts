import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { configState, isDemoMode, supabaseEnv } from '@/lib/config';

/** Routes that do not need a session. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === '/login' || pathname.startsWith('/login/') || pathname === '/auth' || pathname.startsWith('/auth/') ||
    pathname === '/not-configured'
  );
}

/**
 * Refreshes the Supabase session and protects every route except /login and /auth/*.
 * - Demo mode: no Supabase calls at all; everything passes.
 * - Not configured (no Supabase/database env): every route is rewritten to /not-configured, a clear message
 *   page, so no screen tries to reach a database.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  if (isDemoMode()) return NextResponse.next({ request });
  const env = supabaseEnv();
  if (!env || configState().mode === 'unconfigured') {
    if (request.nextUrl.pathname === '/not-configured') return NextResponse.next({ request });
    return NextResponse.rewrite(new URL('/not-configured', request.url));
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  // getUser() validates the token with Supabase Auth (getSession() would trust the cookie).
  const { data } = await supabase.auth.getUser();
  if (!data.user && !isPublicPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return response;
}
