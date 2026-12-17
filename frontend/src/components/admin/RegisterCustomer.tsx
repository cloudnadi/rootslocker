'use client';

import { CURRENCIES, getCountry, type UserProfile } from '@rootslocker/shared';
import { useState } from 'react';
import { adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Input, Select } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';

const EMPTY = { fullName: '', email: '', phone: '', country: '', currency: 'INR' };

/**
 * Staff register an account for a customer who contacted us another way. The customer is emailed a temporary password
 * (staff never see it) and chooses their own password at their first sign-in.
 */
export function RegisterCustomer({ onRegistered, onCancel }: { onRegistered: (customer: UserProfile) => void; onCancel: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.value;
    // Picking a country suggests its usual currency, as on the customer's own registration form.
    setForm((f) => ({ ...f, [k]: value, ...(k === 'country' ? { currency: getCountry(value)?.defaultCurrency ?? f.currency } : {}) }));
  };

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const saved = await adminApi<UserProfile>('/admin/customers', {
        method: 'POST',
        body: { fullName: form.fullName, email: form.email, phone: form.phone, country: form.country, preferredCurrency: form.currency },
      });
      setForm(EMPTY);
      onRegistered(saved);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">{t('admin.customers.registerTitle')}</h2>
      <p className="mb-4 mt-1 text-sm text-charcoal-600">{t('admin.customers.registerHint')}</p>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Input label={t('auth.fullName')} value={form.fullName} onChange={set('fullName')} autoComplete="off" required maxLength={120} /></div>
        <Input label={t('auth.email')} type="email" value={form.email} onChange={set('email')} autoComplete="off" required maxLength={254} />
        <Input label={t('auth.phone')} {...PHONE_INPUT} value={form.phone} onChange={set('phone')} autoComplete="off" required />
        <CountrySelect residence label={t('auth.country')} value={form.country} onChange={set('country')} required />
        <Select label={t('auth.currency')} value={form.currency} onChange={set('currency')} required>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" loading={busy}>{t('admin.customers.registerSubmit')}</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
        </div>
      </form>
    </Card>
  );
}
