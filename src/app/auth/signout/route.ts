import { NextResponse, type NextRequest } from 'next/server';
import { isDemoMode, supabaseEnv } from '@/lib/config';

export async function POST(request: NextRequest) {
  if (!isDemoMode() && supabaseEnv()) {
    const { createSupabaseServerClient } = await import('@/lib/supabase/server');
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
  return NextResponse.redirect(new URL('/login', request.url), { status: 303 });
}
