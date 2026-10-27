'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { t } from '@/i18n';
import { authClient } from '@/lib/auth/client';
import type { Realm } from '@/lib/auth/types';

/** Cognito error codes → messages a person can act on. */
function friendly(err: unknown, realm: Realm): string {
  const e = err as { code?: string; name?: string; message?: string };
  const code = e.code ?? e.name;
  if (code === 'NotAuthorizedException' && /current state/i.test(e.message ?? '')) {
    return realm === 'admin' ? t('auth.resetNotActivatedAdmin') : t('auth.resetNotActivated');
  }
  if (code === 'CodeMismatchException') return t('auth.resetBadCode');
  if (code === 'ExpiredCodeException') return t('auth.resetExpiredCode');
  if (code === 'LimitExceededException' || code === 'TooManyRequestsException') return t('auth.resetTooMany');
  return e.message || t('common.errorGeneric');
}

/** "Forgot password" for customers and staff: e-mailed code → new password. MFA is unchanged. */
export function PasswordResetForm({ realm }: { realm: Realm }) {
  const client = authClient(realm);
  const loginHref = realm === 'admin' ? '/admin/login/' : '/login/';
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError(friendly(err, realm));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h1 className="font-display text-3xl font-semibold">{t('auth.resetTitle')}</h1>
      <p className="mt-2 text-charcoal-600">{step === 'code' ? t('auth.resetCodeSent', { email }) : t('auth.resetIntro')}</p>
      {step === 'done' && (
        <div className="mt-6">
          <Alert tone="success">
            {t('auth.resetDone')} <Link className="font-semibold underline" href={loginHref}>{t('auth.signIn')}</Link>
          </Alert>
        </div>
      )}
      {step === 'email' && (
        <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await client.forgotPassword(email); setStep('code'); }); }}>
          <Input label={t('auth.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" loading={busy}>{t('auth.sendCode')}</Button>
        </form>
      )}
      {step === 'code' && (
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(async () => {
              await client.confirmForgotPassword(email, String(f.get('code')).trim(), String(f.get('password')));
              setStep('done');
            });
          }}
        >
          <Input name="code" label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" required />
          <Input name="password" type="password" label={t('auth.newPassword')} hint={t('auth.passwordHint')} minLength={12} autoComplete="new-password" required />
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" loading={busy}>{t('common.save')}</Button>
            <button type="button" className="text-sm font-semibold underline" onClick={() => { setStep('email'); setError(undefined); }}>{t('auth.resetStartOver')}</button>
          </div>
        </form>
      )}
      {step !== 'done' && (
        <p className="mt-6 text-sm">
          <Link className="font-semibold underline" href={loginHref}>{t('auth.resetBack')}</Link>
        </p>
      )}
    </Card>
  );
}
