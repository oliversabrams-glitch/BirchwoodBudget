import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // PGlite (WASM) and postgres must not be bundled.
  serverExternalPackages: ['@electric-sql/pglite', 'postgres'],
  // Migration SQL files are read from disk at runtime by PGlite (demo mode).
  outputFileTracingIncludes: { '/**': ['./supabase/migrations/**/*.sql'] },
};

export default nextConfig;
