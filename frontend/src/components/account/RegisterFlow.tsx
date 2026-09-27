'use client';

import { COUNTRIES, CURRENCIES, getCountry } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Input, Select } from '@/components/ui';
import { t } from '@/i18n';
import { api } from '@/lib/api';
import { authClient } from '@/lib/auth/client';
import { isLocalDevAuth } from '@/lib/env';

interface Form { fullName: string; email: string; phone: string; country: string; currency: string; password: string }

/** Register → verify email → sign in → create profile + locker. */
export function RegisterFlow() {
  const router = useRouter();
  const client = authClient('customer');
  const [step, setStep] = useState<'details' | 'verify'>('details');
  const initial = COUNTRIES.find((c) => c.priority) ?? COUNTRIES[0]!;
  const [form, setForm] = useState<Form>({ fullName: '', email: '', phone: '', country: initial.code, currency: initial.defaultCurrency, password: '' });
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState(false);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [k]: value, ...(k === 'country' ? { currency: getCountry(value)?.defaultCurrency ?? f.currency } : {}) }));
  };

  async function submitDetails(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const confirm = String(new FormData(e.currentTarget).get('confirm'));
    if (confirm !== form.password) return setError(t('auth.passwordsDontMatch'));
    setBusy(true);
    setError(undefined);
    try {
      await client.signUp({ email: form.email, password: form.password, fullName: form.fullName, country: form.country, currency: form.currency });
      setStep('verify');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code'));
    setBusy(true);
    setError(undefined);
    try {
      await client.confirmSignUp(form.email, code);
      const result = await client.signIn(form.email, form.password);
      if (result.status !== 'SIGNED_IN') return router.replace('/login/');
      // Idempotent: the Cognito post-confirmation trigger may already have created it.
      await api('/auth/profile', {
        body: { fullName: form.fullName, phone: form.phone || undefined, country: form.country, preferredCurrency: form.currency, preferredLanguage: 'en' },
      });
      router.replace('/account/onboarding/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (step === 'verify') {
    return (
      <Card>
        <h1 className="font-serif text-3xl font-semibold">{t('auth.verifyTitle')}</h1>
        <p className="mt-2 text-charcoal-600">{t('auth.verifyIntro', { email: form.email })}</p>
        {isLocalDevAuth && <div className="mt-4"><Alert tone="warning">{t('auth.localRegisterNote')}</Alert></div>}
        <form onSubmit={submitCode} className="mt-6 space-y-4">
          <Input name="code" label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
          {error && <Alert tone="error">{error}</Alert>}
          {info && <Alert tone="success">{info}</Alert>}
          <Button type="submit" loading={busy} className="w-full">{t('auth.verify')}</Button>
          <button type="button" className="text-sm font-semibold text-gold-700 underline" onClick={async () => { await client.resendCode(form.email); setInfo(t('auth.resent')); }}>
            {t('auth.resend')}
          </button>
        </form>
      </Card>
    );
  }

  return (
    <Card>
      <h1 className="font-serif text-3xl font-semibold">{t('auth.registerTitle')}</h1>
      <p className="mt-2 text-charcoal-600">{t('auth.registerIntro')}</p>
      {isLocalDevAuth && <div className="mt-4"><Alert tone="warning">{t('auth.localRegisterNote')}</Alert></div>}
      <form onSubmit={submitDetails} className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Input label={t('auth.fullName')} value={form.fullName} onChange={set('fullName')} autoComplete="name" required maxLength={120} /></div>
        <Input label={t('auth.email')} type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
        <Input label={t('auth.phone')} type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" optional pattern="\+?[0-9 ()-]{6,20}" />
        <Select label={t('auth.country')} value={form.country} onChange={set('country')} required>
          {COUNTRIES.filter((c) => c.code !== 'IN').map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </Select>
        <Select label={t('auth.currency')} value={form.currency} onChange={set('currency')} required>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Input label={t('auth.password')} type="password" value={form.password} onChange={set('password')} autoComplete="new-password" minLength={12} hint={t('auth.passwordHint')} required />
        <Input name="confirm" label={t('auth.confirmPassword')} type="password" autoComplete="new-password" minLength={12} required />
        <div className="sm:col-span-2">
          <Checkbox required label={<>{t('auth.acceptTerms')} (<Link className="underline" href="/legal/terms/">{t('legal.links.terms')}</Link>, <Link className="underline" href="/legal/privacy/">{t('legal.links.privacy')}</Link>)</>} />
        </div>
        {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
        <div className="sm:col-span-2">
          <Button type="submit" loading={busy} className="w-full">{t('auth.createAccount')}</Button>
          <p className="mt-4 text-center text-sm">{t('auth.haveAccount')} <Link href="/login/" className="font-semibold text-gold-700 underline">{t('auth.signIn')}</Link></p>
        </div>
      </form>
    </Card>
  );
}
