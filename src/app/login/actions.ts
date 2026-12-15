'use server';
import { redirect } from 'next/navigation';
import { supabaseEnv } from '@/lib/config';

export interface LoginState {
  error: string | null;
}

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (!supabaseEnv()) return { error: 'Sign-in is not configured.' };
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your email and password.' };
  const { createSupabaseServerClient } = await import('@/lib/supabase/server');
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: 'Those details did not work.' }; // deliberately vague
  redirect('/');
}
