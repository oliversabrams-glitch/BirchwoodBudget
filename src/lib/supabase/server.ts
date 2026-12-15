import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { supabaseEnv } from '@/lib/config';

/** Supabase client for server components, actions and route handlers. Never used in demo mode. */
export async function createSupabaseServerClient() {
  const env = supabaseEnv();
  if (!env) throw new Error('Supabase is not configured');
  const cookieStore = await cookies();
  return createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies cannot be set there. The proxy refreshes the session.
        }
      },
    },
  });
}
