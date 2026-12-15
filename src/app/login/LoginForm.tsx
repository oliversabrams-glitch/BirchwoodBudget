'use client';
import { useActionState } from 'react';
import { signIn, type LoginState } from './actions';
import styles from './login.module.css';

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, { error: null });
  return (
    <form action={action} className={styles.form}>
      <label className={styles.label} htmlFor="email">Email</label>
      <input id="email" name="email" type="email" autoComplete="username" required className={styles.input} />
      <label className={styles.label} htmlFor="password">Password</label>
      <input id="password" name="password" type="password" autoComplete="current-password" required className={styles.input} />
      {state.error ? <p role="alert" className={styles.error}>{state.error}</p> : null}
      <button type="submit" disabled={pending} className={styles.submit}>{pending ? 'Signing in...' : 'Sign in'}</button>
    </form>
  );
}
