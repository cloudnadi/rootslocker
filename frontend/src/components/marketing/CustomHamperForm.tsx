'use client';

import { useState } from 'react';
import { CURRENCIES, OCCASIONS, SUPPORTED_DESTINATION_CODES, SUPPORT_CONTACT, countryLabel, groupDestinations } from '@rootslocker/shared';
import { Alert, Button, Input, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { buildHamperRequestMessage, earliestDeliveryDate, validateHamperRequest, type HamperRequest } from '@/lib/hamper-request';
import { usePublicConfig } from '@/lib/public-config';

const EMPTY: HamperRequest = { name: '', email: '', occasion: '', budget: '', currency: 'INR', recipientCountry: '', deliveryDate: '', message: '' };

/**
 * "Request a custom hamper": shown on the Gift Hampers page while there are no ready-made hampers.
 * Submits to the existing contact handler (POST /public/contact, topic "Gift hampers").
 */
export function CustomHamperForm({ defaults }: { defaults?: { name?: string; email?: string } } = {}) {
  const { config } = usePublicConfig();
  const [values, setValues] = useState<HamperRequest>({ ...EMPTY, name: defaults?.name ?? '', email: defaults?.email ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ ref: string; acknowledged: boolean }>();
  const [failure, setFailure] = useState<string>();

  const set = <K extends keyof HamperRequest>(k: K, v: HamperRequest[K]) => setValues((s) => ({ ...s, [k]: v }));
  const minDate = earliestDeliveryDate(config.giftMinLeadDays);
  const destinations = groupDestinations(SUPPORTED_DESTINATION_CODES);
  const field = (k: keyof HamperRequest) => ({ name: k, value: values[k], error: errors[k] });

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const found = validateHamperRequest(values, config.giftMinLeadDays);
    const next = Object.fromEntries(Object.entries(found).map(([k, code]) => [k, t(`gifts.custom.errors.${code}`, { date: minDate })]));
    setErrors(next);
    if (Object.keys(next).length) {
      document.querySelector<HTMLElement>(`[name="${Object.keys(next)[0]}"]`)?.focus();
      return;
    }
    setBusy(true);
    setFailure(undefined);
    try {
      const message = buildHamperRequestMessage(values, {
        occasion: t(`gifts.occasions.${values.occasion}`),
        recipientCountry: countryLabel(values.recipientCountry),
      });
      const honeypot = new FormData(e.currentTarget).get('website') || undefined;
      const res = await api<{ ticketNumber: string; acknowledgementSent?: boolean }>('/public/contact', {
        realm: 'public',
        body: { name: values.name.trim(), email: values.email.trim(), topic: 'gift-hampers', subject: t('gifts.custom.subject'), message, website: honeypot },
      });
      setSent({ ref: res.ticketNumber, acknowledged: !!res.acknowledgementSent });
    } catch (err) {
      setFailure(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div role="status" data-testid="custom-hamper-sent">
        <Alert tone="success">{t('gifts.custom.sent', { ref: sent.ref })}{sent.acknowledged && <> {t('contact.acknowledged')}</>}</Alert>
      </div>
    );
  }

  return (
    <div data-testid="custom-hamper-form" className="rounded-3xl border border-line bg-white p-6 sm:p-8">
      <p className="text-charcoal-800">{t('gifts.custom.intro', { reply: SUPPORT_CONTACT.replyTime })}</p>
      <form onSubmit={submit} noValidate className="mt-6 grid gap-4 sm:grid-cols-2" aria-label={t('gifts.custom.title')}>
        <Input {...field('name')} label={t('contact.name')} autoComplete="name" required maxLength={120} onChange={(e) => set('name', e.target.value)} />
        <Input {...field('email')} type="email" label={t('contact.email')} autoComplete="email" required maxLength={200} onChange={(e) => set('email', e.target.value)} />
        <Select {...field('occasion')} label={t('gifts.account.occasion')} required onChange={(e) => set('occasion', e.target.value)}>
          <option value="">{t('gifts.custom.choose')}</option>
          {OCCASIONS.map((o) => <option key={o} value={o}>{t(`gifts.occasions.${o}`)}</option>)}
        </Select>
        <Select {...field('recipientCountry')} label={t('gifts.custom.recipientCountry')} required onChange={(e) => set('recipientCountry', e.target.value)}>
          <option value="">{t('gifts.custom.choose')}</option>
          <option value="IN">India</option>
          {destinations.europe.length > 0 && (
            <optgroup label={t('site.calc.destinationEurope', { count: destinations.europe.length })}>
              {destinations.europe.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </optgroup>
          )}
          <optgroup label={t('site.calc.destinationOther')}>
            {destinations.other.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </optgroup>
        </Select>
        <div className="grid grid-cols-[1fr_auto] items-start gap-2">
          <Input {...field('budget')} type="number" inputMode="decimal" min="1" step="1" label={t('gifts.custom.budget')} required onChange={(e) => set('budget', e.target.value)} />
          <Select name="currency" label={t('gifts.custom.currency')} value={values.currency} onChange={(e) => set('currency', e.target.value)}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
        <Input {...field('deliveryDate')} type="date" min={minDate} label={t('gifts.custom.deliveryDate')} hint={t('gifts.custom.deliveryHint', { days: config.giftMinLeadDays })} required onChange={(e) => set('deliveryDate', e.target.value)} />
        <div className="sm:col-span-2">
          <Textarea name="message" label={t('gifts.custom.message')} hint={t('gifts.custom.messageHint')} optional maxLength={3000} rows={5} value={values.message} onChange={(e) => set('message', e.target.value)} />
        </div>
        {/* Honeypot for bots — hidden from people and assistive technology. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
        {failure && <div className="sm:col-span-2"><Alert tone="error">{failure}</Alert></div>}
        <div className="sm:col-span-2"><Button type="submit" loading={busy}>{t('gifts.custom.submit')}</Button></div>
      </form>
    </div>
  );
}
