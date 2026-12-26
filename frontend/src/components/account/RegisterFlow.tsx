'use client';

import { CURRENCIES, getCountry } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, Checkbox, Input, Select } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { PasswordChecklist } from './PasswordChecklist';
import { detectCountry } from '@/lib/country';
import { passwordMeetsPolicy } from '@/lib/password';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';
import { api } from '@/lib/api';
import { trackSignupConversion } from '@/lib/analytics';
import { authClient } from '@/lib/auth/client';
import { isLocalDevAuth } from '@/lib/env';
import { codeErrorMessage, resendCodeNeutral, signUpNeutral } from '@/lib/auth/neutral-signup';

interface Form { fullName: string; email: string; phone: string; country: string; currency: string; password: string; marketing: boolean }

/** Register → verify email → sign in → create profile + locker. */
export function RegisterFlow() {
  const router = useRouter();
  const client = authClient('customer');
  const [step, setStep] = useState<'details' | 'verify'>('details');
  const [form, setForm] = useState<Form>({ fullName: '', email: '', phone: '', country: '', currency: 'INR', password: '', marketing: false });

  // Pre-fill from the browser language when it clearly names a destination (ja-JP → Japan). "en-US" is the factory
  // default of most browsers wherever they are used, so it is not trusted: the country then stays on the
  // "Select your country" prompt and the visitor chooses. Picking a country suggests its usual currency.
  useEffect(() => {
    const detected = detectCountry();
    if (detected && detected !== 'US') setForm((f) => (f.country ? f : { ...f, country: detected, currency: getCountry(detected)?.defaultCurrency ?? f.currency }));
  }, []);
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
    if (!passwordMeetsPolicy(form.password)) return setError(t('auth.passwordHint'));
    if (confirm !== form.password) return setError(t('auth.passwordsDontMatch'));
    setBusy(true);
    setError(undefined);
    try {
      // A taken email goes to the same code screen as a new one, so the page never reveals an existing account (BUG-012).
      await signUpNeutral(client, { email: form.email, password: form.password, fullName: form.fullName, country: form.country, currency: form.currency });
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
      try {
        await client.confirmSignUp({ email: form.email, password: form.password, fullName: form.fullName, country: form.country, currency: form.currency, phone: form.phone }, code);
      } catch (err) {
        return setError(codeErrorMessage(err));
      }
      trackSignupConversion();
      // The account was just created with this password; if signing in still fails, the login page takes over.
      const result = await client.signIn(form.email, form.password).catch(() => undefined);
      if (result?.status !== 'SIGNED_IN') return router.replace('/login/');
      // Idempotent: the Cognito post-confirmation trigger may already have created it.
      await api('/auth/profile', {
        body: { fullName: form.fullName, phone: form.phone || undefined, country: form.country, preferredCurrency: form.currency, preferredLanguage: 'en' },
      });
      // The answer to "Send me news and offers", ticked or not, is saved either way: an unticked box is recorded as a no.
      await api('/me', { method: 'PATCH', body: { notificationPreferences: { marketing: form.marketing } } }).catch(() => undefined);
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
        <h1 className="font-display text-3xl font-semibold">{t('auth.verifyTitle')}</h1>
        <p className="mt-2 text-charcoal-600">{t('auth.verifyIntro', { email: form.email })}</p>
        {isLocalDevAuth && <div className="mt-4"><Alert tone="warning">{t('auth.localRegisterNote')}</Alert></div>}
        <form onSubmit={submitCode} className="mt-6 space-y-4">
          <Input name="code" label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
          {error && <Alert tone="error">{error}</Alert>}
          {info && <Alert tone="success">{info}</Alert>}
          <Button type="submit" loading={busy} className="w-full">{t('auth.verify')}</Button>
          <button type="button" className="text-sm font-semibold text-accent-700 underline" onClick={async () => { setError(undefined); try { await resendCodeNeutral(client, form.email); setInfo(t('auth.resent')); } catch (err) { setError(codeErrorMessage(err)); } }}>
            {t('auth.resend')}
          </button>
        </form>
        <p className="mt-6 text-sm text-charcoal-600" data-testid="verify-have-account">
          {t('auth.verifyHaveAccount')} <Link href="/login/" className="font-semibold text-accent-700 underline">{t('auth.signIn')}</Link> · <Link href="/forgot-password/" className="font-semibold text-accent-700 underline">{t('auth.verifyResetPassword')}</Link>
        </p>
      </Card>
    );
  }

  return (
    <Card>
      <h1 className="font-display text-3xl font-semibold">{t('auth.registerTitle')}</h1>
      <p className="mt-2 text-charcoal-600">{t('auth.registerIntro')}</p>
      {isLocalDevAuth && <div className="mt-4"><Alert tone="warning">{t('auth.localRegisterNote')}</Alert></div>}
      <form onSubmit={submitDetails} className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Input label={t('auth.fullName')} value={form.fullName} onChange={set('fullName')} autoComplete="name" required maxLength={120} /></div>
        <Input label={t('auth.email')} type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
        <Input label={t('auth.phone')} {...PHONE_INPUT} value={form.phone} onChange={set('phone')} required />
        <CountrySelect residence label={t('auth.country')} value={form.country} onChange={set('country')} hint={t('auth.indiaResidentNote')} required />
        <Select label={t('auth.currency')} value={form.currency} onChange={set('currency')} required>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Input label={t('auth.password')} type="password" value={form.password} onChange={set('password')} autoComplete="new-password" minLength={12} hint={<PasswordChecklist id="register-password-checklist" password={form.password} />} required />
        <Input name="confirm" label={t('auth.confirmPassword')} type="password" autoComplete="new-password" minLength={12} required />
        <div className="sm:col-span-2">
          <Checkbox required label={<>{t('auth.acceptTermsStart')} <Link className="underline" href="/legal/terms/">{t('legal.links.terms')}</Link> {t('auth.acceptTermsAnd')} <Link className="underline" href="/legal/privacy/">{t('legal.links.privacy')}</Link></>} />
        </div>
        <div className="sm:col-span-2">
          <Checkbox name="marketing" data-testid="register-marketing" label={t('auth.marketingOptIn')} checked={form.marketing} onChange={(e) => setForm((f) => ({ ...f, marketing: e.target.checked }))} />
        </div>
        {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
        <div className="sm:col-span-2">
          <Button type="submit" loading={busy} className="w-full">{t('auth.createAccount')}</Button>
          <p className="mt-4 text-center text-sm">{t('auth.haveAccount')} <Link href="/login/" className="font-semibold text-accent-700 underline">{t('auth.signIn')}</Link></p>
        </div>
      </form>
    </Card>
  );
}
