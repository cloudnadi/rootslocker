'use client';

import { useState } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { t } from '@/i18n';
import { authClient } from '@/lib/auth/client';

export default function ForgotPasswordPage() {
  const client = authClient('customer');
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
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h1 className="font-serif text-3xl font-semibold">{t('auth.resetTitle')}</h1>
      <p className="mt-2 text-charcoal-600">{t('auth.resetIntro')}</p>
      {step === 'done' && <div className="mt-6"><Alert tone="success">{t('auth.resetDone')} <a className="underline" href="/login/">{t('auth.signIn')}</a></Alert></div>}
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
            void run(async () => { await client.confirmForgotPassword(email, String(f.get('code')), String(f.get('password'))); setStep('done'); });
          }}
        >
          <Input name="code" label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" required />
          <Input name="password" type="password" label={t('auth.newPassword')} hint={t('auth.passwordHint')} minLength={12} autoComplete="new-password" required />
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" loading={busy}>{t('common.save')}</Button>
        </form>
      )}
    </Card>
  );
}
