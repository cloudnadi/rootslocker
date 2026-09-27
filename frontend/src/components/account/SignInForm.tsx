'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { t } from '@/i18n';
import { authClient } from '@/lib/auth/client';
import type { Realm, SignInResult } from '@/lib/auth/types';
import { isLocalDevAuth } from '@/lib/env';

/** Safe post-login redirect: only same-site relative paths are honoured. */
export function safeNext(next: string | null, fallback: string) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : fallback;
}

export function SignInForm({ realm }: { realm: Realm }) {
  const router = useRouter();
  const params = useSearchParams();
  const home = realm === 'admin' ? '/admin/' : '/account/';
  const [step, setStep] = useState<'credentials' | 'mfa' | 'newPassword'>('credentials');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function handle(result: SignInResult) {
    if (result.status === 'SIGNED_IN') router.replace(safeNext(params.get('next'), home));
    else if (result.status === 'MFA_REQUIRED') setStep('mfa');
    else if (result.status === 'NEW_PASSWORD_REQUIRED') setStep('newPassword');
    else if (result.status === 'NOT_CONFIRMED') setError(t('auth.verifyTitle'));
  }

  async function run(fn: () => Promise<SignInResult>) {
    setBusy(true);
    setError(undefined);
    try {
      await handle(await fn());
    } catch (err) {
      setError((err as Error).message || t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  const client = authClient(realm);
  return (
    <Card>
      <h1 className="font-serif text-3xl font-semibold">{realm === 'admin' ? t('auth.adminLoginTitle') : step === 'mfa' ? t('auth.mfaTitle') : t('auth.loginTitle')}</h1>
      <p className="mt-2 text-charcoal-600">{realm === 'admin' ? t('auth.adminLoginIntro') : step === 'mfa' ? t('auth.mfaIntro') : t('auth.loginIntro')}</p>
      {isLocalDevAuth && (
        <div className="mt-4">
          <Alert tone="warning">
            <Link className="font-semibold underline" href={`/dev-login/?realm=${realm}`}>{t('auth.devLogin')}</Link>
          </Alert>
        </div>
      )}
      <div className="mt-6">
        {step === 'credentials' && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(() => client.signIn(String(f.get('email')), String(f.get('password'))));
            }}
          >
            <Input name="email" type="email" label={t('auth.email')} autoComplete="email" required />
            <Input name="password" type="password" label={t('auth.password')} autoComplete="current-password" required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{busy ? t('auth.signingIn') : t('auth.signIn')}</Button>
          </form>
        )}
        {step === 'mfa' && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => client.submitMfa(String(new FormData(e.currentTarget).get('code')))); }}>
            <Input name="code" label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{t('auth.verify')}</Button>
          </form>
        )}
        {step === 'newPassword' && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => client.completeNewPassword(String(new FormData(e.currentTarget).get('password')))); }}>
            <Input name="password" type="password" label={t('auth.newPassword')} hint={t('auth.passwordHint')} autoComplete="new-password" minLength={12} required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{t('common.save')}</Button>
          </form>
        )}
      </div>
      {realm === 'customer' && step === 'credentials' && (
        <div className="mt-6 flex flex-wrap justify-between gap-2 text-sm">
          <Link href="/forgot-password/" className="font-semibold text-gold-700 underline">{t('auth.forgot')}</Link>
          <span>{t('auth.noAccount')} <Link href="/register/" className="font-semibold text-gold-700 underline">{t('auth.createAccount')}</Link></span>
        </div>
      )}
    </Card>
  );
}
