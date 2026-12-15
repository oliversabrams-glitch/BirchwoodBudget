/** Runtime configuration. Environment variables only (binding rule 6). Safe to import anywhere. */

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === '1';
}

export function supabaseEnv(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export type ConfigState =
  | { mode: 'demo' }
  | { mode: 'live' }
  | { mode: 'unconfigured'; missing: string[] };

/** What the app can do with the current environment. */
export function configState(): ConfigState {
  if (isDemoMode()) return { mode: 'demo' };
  const missing = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'DATABASE_URL'].filter((k) => !process.env[k]);
  return missing.length ? { mode: 'unconfigured', missing } : { mode: 'live' };
}
