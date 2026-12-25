'use client';

import { CURRENCIES, type Address } from '@rootslocker/shared';
import { useState } from 'react';
import { useProfile } from '@/components/account/AccountShell';
import { AddressForm } from '@/components/account/AddressForm';
import { DeactivateAccountCard } from '@/components/account/DeactivateAccountCard';
import { IdentityVerificationCard } from '@/components/account/IdentityVerificationCard';
import { Alert, Badge, Button, Card, Checkbox, Input, Loading, PageHeader, Select } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';
import { api, ApiError, useApi } from '@/lib/api';

export default function ProfilePage() {
  const { profile, reload } = useProfile();
  const addresses = useApi<{ items: Address[] }>('/me/addresses');
  const [editing, setEditing] = useState<Address | 'new' | null>(null);
  const hasBilling = !!addresses.data?.items.some((a) => a.type === 'BILLING');
  const hasShipping = !!addresses.data?.items.some((a) => a.type === 'SHIPPING');
  // An older account may have no phone in its details yet: offer the billing address's number, which is always set.
  const billingPhone = addresses.data?.items.find((a) => a.type === 'BILLING')?.phone;
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const nameLocked = !!profile.identityVerification && !['REJECTED', 'EXPIRED'].includes(profile.identityVerification.status);

  async function saveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(undefined);
    try {
      await api('/me', {
        method: 'PATCH',
        body: {
          fullName: f.get('fullName'),
          phone: f.get('phone'),
          whatsappNumber: f.get('whatsappNumber'),
          country: f.get('country'),
          preferredCurrency: f.get('currency'),
          notificationPreferences: { email: f.get('email') === 'on', marketing: f.get('marketing') === 'on' },
        },
      });
      await reload();
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    }
  }

  return (
    <>
      <PageHeader title={t('profile.title')} />
      <div className="space-y-6">
        <Card>
          <h2 className="mb-4 text-lg font-bold">{t('profile.details')}</h2>
          <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2" onChange={() => setSaved(false)}>
            {/* Locked while an ID is pending or verified: the name is what staff check against it. */}
            {nameLocked
              ? <Input name="fullName" label={t('auth.fullName')} value={profile.fullName} readOnly hint={t('identity.nameLocked')} />
              : <Input name="fullName" label={t('auth.fullName')} defaultValue={profile.fullName} required />}
            <Input label={t('auth.email')} value={profile.email} readOnly disabled />
            <Input name="phone" {...PHONE_INPUT} label={t('auth.phone')} defaultValue={profile.phone ?? billingPhone} required key={profile.phone ?? billingPhone ?? ''} />
            <Input name="whatsappNumber" {...PHONE_INPUT} autoComplete="off" label={t('profile.whatsappNumber')} hint={t('profile.whatsappNumberHint')} defaultValue={profile.whatsappNumber} optional />
            <CountrySelect residence name="country" label={t('auth.country')} defaultValue={profile.country} />
            <Select name="currency" label={t('auth.currency')} defaultValue={profile.preferredCurrency}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </Select>
            <fieldset className="space-y-2 sm:col-span-2">
              <legend className="mb-2 text-sm font-semibold">{t('profile.notificationPrefs')}</legend>
              <Checkbox name="email" label={t('profile.email')} defaultChecked={profile.notificationPreferences.email} />
              <Checkbox label={t('profile.inApp')} checked disabled readOnly />
              <Checkbox label={t('profile.sms')} disabled />
              <Checkbox label={t('profile.whatsapp')} disabled />
              <Checkbox name="marketing" label={t('profile.marketing')} defaultChecked={profile.notificationPreferences.marketing} />
            </fieldset>
            {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
            <div className="flex items-center gap-3 sm:col-span-2">
              <Button type="submit">{t('common.save')}</Button>
              {saved && <span role="status" className="text-sm font-semibold text-earth-sage">{t('profile.saved')}</span>}
            </div>
          </form>
        </Card>
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">{t('profile.addresses')}</h2>
            {!editing && <Button variant="secondary" onClick={() => setEditing('new')}>{t('profile.addAddress')}</Button>}
          </div>
          {editing && (
            <div className="mb-6 rounded-2xl bg-mist-100 p-4">
              <AddressForm
                defaultCountry={profile.country}
                hasBilling={hasBilling}
                initial={editing === 'new' ? undefined : editing}
                onSaved={() => { setEditing(null); void addresses.reload(); }}
                onCancel={() => setEditing(null)}
              />
            </div>
          )}
          {!addresses.loading && !editing && !hasBilling && <div className="mb-4"><Alert tone="warning">{t('profile.missingBilling')}</Alert></div>}
          {!addresses.loading && !editing && !hasShipping && <div className="mb-4"><Alert tone="warning">{t('profile.missingShipping')}</Alert></div>}
          {addresses.loading ? <Loading /> : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {addresses.data?.items.map((a) => (
                <li key={a.id} className="rounded-2xl border border-charcoal-900/10 p-4 text-sm">
                  <div className="mb-2 flex flex-wrap gap-2">
                    <Badge>{t(`profile.addressTypes.${a.type}`)}</Badge>
                    {a.isDefault && <Badge tone="accent">{t('profile.default')}</Badge>}
                    {a.label && <Badge tone="blue">{a.label}</Badge>}
                  </div>
                  <address className="not-italic">
                    {a.name}<br />{a.line1}{a.line2 && <><br />{a.line2}</>}<br />{a.city} {a.region} {a.postalCode}<br />{a.country} · {a.phone}
                  </address>
                  <div className="mt-3 flex gap-3">
                    <button className="font-semibold underline" onClick={() => setEditing(a)}>{t('common.edit')}</button>
                    {a.type !== 'BILLING' && <button className="font-semibold text-earth-clay underline" onClick={async () => { await api(`/me/addresses/${a.id}`, { method: 'DELETE' }); void addresses.reload(); }}>{t('profile.delete')}</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <IdentityVerificationCard onChanged={() => void reload()} />
        {profile.status === 'ACTIVE' && <DeactivateAccountCard />}
      </div>
    </>
  );
}
