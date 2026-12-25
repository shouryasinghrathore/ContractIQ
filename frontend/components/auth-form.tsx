'use client';

import { ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { contractApi } from '@/lib/api';

export function AuthForm({
  mode,
  expired,
}: {
  mode: 'login' | 'register';
  expired: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const reduce = useReducedMotion();
  const register = mode === 'register';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      await contractApi.authenticate(
        mode,
        String(data.get('email')).trim(),
        String(data.get('password')),
      );
      window.location.replace('/');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Could not sign in.',
      );
      setBusy(false);
    }
  }

  return (
    <motion.div
      className="auth-form-wrap"
      initial={reduce ? false : { opacity: 0, y: 9 }}
      animate={{ opacity: 1, y: 0 }}
    >
      <h1>{register ? 'Create your account' : 'Welcome back'}</h1>
      <p>
        {register
          ? 'Start reviewing contracts in your private workspace.'
          : 'Sign in to your contract workspace.'}
      </p>
      {expired && !register && (
        <p className="auth-notice" role="status">
          Your session expired. Sign in to continue.
        </p>
      )}
      <form className="auth-form" onSubmit={submit}>
        <label htmlFor="email">Email address</label>
        <input
          name="email"
          id="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          required
          maxLength={254}
        />
        <label htmlFor="password">Password</label>
        <div className="password-field">
          <input
            name="password"
            id="password"
            type={visible ? 'text' : 'password'}
            autoComplete={register ? 'new-password' : 'current-password'}
            placeholder={
              register ? 'Use at least 12 characters' : 'Enter your password'
            }
            required
            minLength={register ? 12 : undefined}
            maxLength={128}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={visible ? 'Hide password' : 'Show password'}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </Button>
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <Button type="submit" className="auth-submit" disabled={busy}>
          {busy ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <>
              {register ? 'Create account' : 'Sign in'} <ArrowRight />
            </>
          )}
        </Button>
      </form>
      <p className="auth-switch">
        {register ? 'Already have an account?' : 'New to ContractIQ?'}{' '}
        <Link href={register ? '/login' : '/login?mode=register'}>
          {register ? 'Sign in' : 'Create an account'}
        </Link>
      </p>
    </motion.div>
  );
}
