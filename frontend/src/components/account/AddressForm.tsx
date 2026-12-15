'use client';

import { ADDRESS_COUNTRY_CODES, ADDRESS_TYPES, getCountry, isAddressCountry, type Address, type CountryInfo } from '@rootslocker/shared';
import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';
import { api, ApiError } from '@/lib/api';

/** The countries we ship to, A–Z, then India (domestic addresses). Never a country we cannot serve (BUG-016). */
const ADDRESS_COUNTRIES: CountryInfo[] = (() => {
  const all = ADDRESS_COUNTRY_CODES.flatMap((c) => getCountry(c) ?? []);
  return [...all.filter((c) => c.code !== 'IN').sort((a, b) => a.name.localeCompare(b.name, 'en')), ...all.filter((c) => c.code === 'IN')];
})();

/** Country-aware address form: labels and postal-code hints follow the selected country. */
export function AddressForm({ defaultCountry, initial, fixedType, hasBilling, onSaved, onCancel, save, reasonLabel }: { defaultCountry: string; initial?: Address; /** Onboarding asks for one kind at a time. */ fixedType?: 'BILLING' | 'SHIPPING'; /** A customer has one billing address only: once it exists, new addresses are shipping addresses. */ hasBilling?: boolean; onSaved: (a: Address) => void; onCancel?: () => void; /** Staff use: saves through another API instead of /me/addresses. */ save?: (body: Record<string, unknown>, initial?: Address) => Promise<Address>; /** Staff use: shows a required reason field, sent as `reason`. */ reasonLabel?: string }) {
  // A billing address stays billing; everything else the customer adds is a shipping address (domestic or international).
  const locked = fixedType ?? (initial?.type === 'BILLING' ? 'BILLING' : hasBilling && !initial ? 'SHIPPING' : undefined);
  const [chosenType, setChosenType] = useState<Address['type']>(initial?.type ?? 'SHIPPING');
  const type = locked ?? chosenType;
  // A new address starts on the customer's country when we serve it; otherwise they choose.
  const [country, setCountry] = useState(initial?.country ?? (isAddressCountry(defaultCountry) ? defaultCountry : ''));
  // An address saved before the list was narrowed keeps showing its country, so editing never silently changes it.
  const legacy = initial && !isAddressCountry(initial.country) ? getCountry(initial.country) : undefined;
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const info = getCountry(country);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      type,
      label: f.get('label') || undefined,
      name: f.get('name'),
      line1: f.get('line1'),
      line2: f.get('line2') || undefined,
      city: f.get('city'),
      region: f.get('region') || '',
      postalCode: f.get('postalCode'),
      country,
      phone: f.get('phone'),
      isDefault: f.get('isDefault') === 'on',
      ...(reasonLabel ? { reason: f.get('reason') } : {}),
    };
    setBusy(true);
    setError(undefined);
    try {
      const saved = save ? await save(body, initial) : await api<Address>(initial ? `/me/addresses/${initial.id}` : '/me/addresses', { method: initial ? 'PATCH' : 'POST', body });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ') : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  const f = 'profile.addressFields';
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      {locked ? (
        <p className="sm:col-span-2 text-sm text-charcoal-600" data-testid="address-type-note">{t(locked === 'BILLING' ? 'profile.billingNote' : 'profile.shippingNote')}</p>
      ) : (
        <Select label={t(`${f}.type`)} value={type} onChange={(e) => setChosenType(e.target.value as Address['type'])}>
          {ADDRESS_TYPES.filter((a) => a !== 'SAVED' || initial?.type === 'SAVED').map((a) => <option key={a} value={a}>{t(`profile.addressTypes.${a}`)}</option>)}
        </Select>
      )}
      <Input name="label" label={t(`${f}.label`)} defaultValue={initial?.label} optional maxLength={60} />
      <Select label={t(`${f}.country`)} value={country} onChange={(e) => setCountry(e.target.value)} required>
        <option value="" disabled>{t('common.selectCountryPlaceholder')}</option>
        {[...ADDRESS_COUNTRIES, ...(legacy ? [legacy] : [])].map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
      </Select>
      <Input name="name" label={t(`${f}.name`)} defaultValue={initial?.name} required autoComplete="name" />
      {info?.addressOrder === 'postal-first' && (
        <Input name="postalCode" label={info.postalCodeLabel} defaultValue={initial?.postalCode} required autoComplete="postal-code" />
      )}
      <div className="sm:col-span-2"><Input name="line1" label={t(`${f}.line1`)} defaultValue={initial?.line1} required autoComplete="address-line1" /></div>
      <div className="sm:col-span-2"><Input name="line2" label={t(`${f}.line2`)} defaultValue={initial?.line2} optional autoComplete="address-line2" /></div>
      <Input name="city" label={t(`${f}.city`)} defaultValue={initial?.city} required autoComplete="address-level2" />
      <Input name="region" label={info?.regionLabel ?? t(`${f}.region`)} defaultValue={initial?.region} optional autoComplete="address-level1" />
      {info?.addressOrder !== 'postal-first' && (
        <Input name="postalCode" label={info?.postalCodeLabel ?? t(`${f}.postalCode`)} defaultValue={initial?.postalCode} required autoComplete="postal-code" />
      )}
      <Input name="phone" {...PHONE_INPUT} label={t(`${f}.phone`)} defaultValue={initial?.phone} required placeholder={info?.phonePrefix ? `${info.phonePrefix} …` : PHONE_INPUT.placeholder} />
      {type !== 'BILLING' && <div className="sm:col-span-2"><Checkbox name="isDefault" label={t(`${f}.isDefault`)} defaultChecked={initial?.isDefault} /></div>}
      {reasonLabel && <div className="sm:col-span-2"><Textarea name="reason" label={reasonLabel} rows={2} required /></div>}
      {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" loading={busy}>{t('common.save')}</Button>
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>}
      </div>
    </form>
  );
}
