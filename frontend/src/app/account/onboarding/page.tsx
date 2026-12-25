'use client';

import { CURRENCIES, getCountry, type Address, type UserProfile } from '@rootslocker/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AddressForm } from '@/components/account/AddressForm';
import { Alert, Button, Card, Checkbox, Input, Loading, PageHeader, Select } from '@/components/ui';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';
import { api, useApi } from '@/lib/api';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { detectCountry } from '@/lib/country';
import { useAuth } from '@/lib/auth/AuthProvider';

/** Completes onboarding: (profile if missing) → billing address → shipping address → notification preferences. */
export default function OnboardingPage() {
  const router = useRouter();
  const { session } = useAuth();
  const me = useApi<{ profile: UserProfile | null }>('/me');
  const addresses = useApi<{ items: Address[] }>(me.data?.profile ? '/me/addresses' : null);
  const [step, setStep] = useState<'billing' | 'shipping' | 'prefs'>();
  const [error, setError] = useState<string>();
  const [country, setCountry] = useState(() => detectCountry());

  if (me.loading || addresses.loading) return <Loading />;
  const profile = me.data?.profile;
  // Both addresses are required; one the customer already has is not asked for again.
  const hasBilling = !!addresses.data?.items.some((a) => a.type === 'BILLING');
  const hasShipping = !!addresses.data?.items.some((a) => a.type === 'SHIPPING');
  const current = step ?? (!hasBilling ? 'billing' : !hasShipping ? 'shipping' : 'prefs');

  if (!profile) {
    return (
      <Card>
        <PageHeader title={t('onboarding.title')} />
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              await api('/auth/profile', { body: { fullName: f.get('fullName'), phone: f.get('phone'), country, preferredCurrency: f.get('currency'), preferredLanguage: 'en' } });
              window.location.reload();
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <div className="sm:col-span-2"><Input name="fullName" label={t('auth.fullName')} defaultValue={session?.name} required /></div>
          <CountrySelect residence label={t('auth.country')} value={country} onChange={(e) => setCountry(e.target.value)} hint={t('auth.indiaResidentNote')} required />
          <Select name="currency" label={t('auth.currency')} key={country} defaultValue={country ? getCountry(country)?.defaultCurrency : 'USD'}>
            {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </Select>
          <Input name="phone" {...PHONE_INPUT} label={t('auth.phone')} required />
          {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
          <div className="sm:col-span-2"><Button type="submit">{t('common.next')}</Button></div>
        </form>
      </Card>
    );
  }

  return (
    <>
      <PageHeader title={t('onboarding.title')} intro={profile.lockerId ? `${t('locker.lockerId')}: ${profile.lockerId}` : undefined} />
      {current === 'billing' ? (
        <Card>
          <h2 className="text-xl font-bold">{t('onboarding.billingTitle')}</h2>
          <p className="mb-6 mt-1 text-charcoal-600">{t('onboarding.billingIntro')}</p>
          <AddressForm defaultCountry={profile.country} fixedType="BILLING" onSaved={() => setStep(hasShipping ? 'prefs' : 'shipping')} />
        </Card>
      ) : current === 'shipping' ? (
        <Card>
          <h2 className="text-xl font-bold">{t('onboarding.addressTitle')}</h2>
          <p className="mb-6 mt-1 text-charcoal-600">{t('onboarding.addressIntro')}</p>
          <AddressForm defaultCountry={profile.country} fixedType="SHIPPING" onSaved={() => setStep('prefs')} />
        </Card>
      ) : (
        <Card>
          <h2 className="mb-4 text-xl font-bold">{t('onboarding.prefsTitle')}</h2>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              await api('/me', { method: 'PATCH', body: { onboardingCompleted: true, notificationPreferences: { email: f.get('email') === 'on', marketing: f.get('marketing') === 'on' } } });
              router.replace('/account/');
            }}
          >
            <Checkbox name="email" label={t('profile.email')} defaultChecked />
            <Checkbox label={t('profile.inApp')} checked disabled readOnly />
            <Checkbox label={t('profile.whatsapp')} disabled />
            <Checkbox name="marketing" label={t('profile.marketing')} defaultChecked={profile.notificationPreferences.marketing} />
            <Button type="submit" className="mt-4">{t('onboarding.done')}</Button>
          </form>
        </Card>
      )}
    </>
  );
}
