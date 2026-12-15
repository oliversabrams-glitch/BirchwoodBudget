// Next.js 16 renamed the `middleware` file convention to `proxy`. It is the same thing: it runs before every
// matched request and protects every route except /login and /auth/* (see lib/supabase/middleware.ts).
import type { NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
