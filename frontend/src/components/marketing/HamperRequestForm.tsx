'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CURRENCIES, OCCASIONS, SUPPORTED_DESTINATION_CODES, SUPPORT_CONTACT, groupDestinations } from '@rootslocker/shared';
import { Alert, Button, Checkbox, Input, Select, Textarea } from '@/components/ui';
import { useHampers } from '@/components/marketing/HampersAvailability';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';
import { api, ApiError } from '@/lib/api';
import { submitHamperRequest } from '@/lib/hamper-submit';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';
import { useCaptcha } from '@/lib/captcha';
import { EMPTY_HAMPER_REQUEST, earliestDeliveryDate, hamperLeadDays, validateHamperRequest, type HamperRequest } from '@/lib/hamper-request';
import { inr } from '@/lib/format';
import { usePublicConfig } from '@/lib/public-config';

/**
 * "Request a hamper": choose a ready-made hamper (or a custom one), say who it is for and where it goes, and send.
 * Submits to the existing contact handler (POST /public/contact, topic "Gift hampers"). A signed-in customer's name
 * and e-mail are filled in. Nothing is sent until every required field is valid.
 */
export function HamperRequestForm({ defaults }: { defaults?: { name?: string; email?: string } } = {}) {
  const { config } = usePublicConfig();
  const { hampers, selected, choose } = useHampers();
  const session = useCustomerSession();
  const router = useRouter();
  const captcha = useCaptcha('contact');
  const [values, setValues] = useState<HamperRequest>({ ...EMPTY_HAMPER_REQUEST, name: defaults?.name ?? '', email: defaults?.email ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ ref: string; acknowledged: boolean }>();
  const [failure, setFailure] = useState<string>();

  // A signed-in customer does not retype their own name and e-mail.
  useEffect(() => {
    if (defaults || session.state !== 'in') return;
    let live = true;
    api<{ profile: { fullName: string; email: string } | null }>('/me')
      .then((me) => live && me.profile && setValues((v) => ({ ...v, name: v.name || me.profile!.fullName, email: v.email || me.profile!.email })))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [defaults, session.state]);

  // Choosing a hamper on a card fills the "Selected hamper" field.
  useEffect(() => setValues((v) => (v.hamper === selected ? v : { ...v, hamper: selected })), [selected]);

  const set = <K extends keyof HamperRequest>(k: K, v: HamperRequest[K]) => setValues((s) => ({ ...s, [k]: v }));
  const abroad = !!values.recipientCountry && values.recipientCountry !== 'IN';
  const minDate = earliestDeliveryDate(hamperLeadDays(values.recipientCountry, config.giftMinLeadDays));
  const destinations = groupDestinations(SUPPORTED_DESTINATION_CODES);
  const field = (k: keyof HamperRequest) => ({ name: k, value: values[k] as string, error: errors[k] });
  const chosen = hampers.find((h) => h.slug === values.hamper);
  const privacy = t('gifts.custom.consent').split('{{privacy}}');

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
      const res = await submitHamperRequest(api, {
        signedIn: session.state === 'in',
        values,
        hamperName: chosen?.name,
        honeypot: String(new FormData(e.currentTarget).get('website') || '') || undefined,
        captchaToken: captcha.token(),
      });
      // Signed in: the request is now a gift order, so go to where it can be followed.
      if (res.kind === 'account') {
        router.push(`/account/gifts/view/?id=${res.giftOrderId}&created=1`);
        return;
      }
      setSent({ ref: res.ref, acknowledged: res.acknowledged });
    } catch (err) {
      setFailure(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      captcha.reset();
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
        <h3 className="text-sm font-bold uppercase tracking-widest text-accent-700 sm:col-span-2">{t('gifts.custom.you')}</h3>
        <Input {...field('name')} label={t('contact.name')} autoComplete="name" required maxLength={120} onChange={(e) => set('name', e.target.value)} />
        <Input {...field('email')} type="email" label={t('contact.email')} autoComplete="email" required maxLength={200} onChange={(e) => set('email', e.target.value)} />

        <h3 className="mt-2 text-sm font-bold uppercase tracking-widest text-accent-700 sm:col-span-2">{t('gifts.custom.hamperHeading')}</h3>
        <Select
          name="hamper"
          label={t('gifts.custom.selectedHamper')}
          value={values.hamper}
          onChange={(e) => { set('hamper', e.target.value); choose(e.target.value); }}
        >
          <option value="">{t('gifts.custom.customOption')}</option>
          {hampers.map((h) => <option key={h.slug} value={h.slug}>{h.name} · {t('gifts.fromPrice', { price: inr(h.priceInr) })}</option>)}
        </Select>
        <Select {...field('occasion')} label={t('gifts.account.occasion')} required onChange={(e) => set('occasion', e.target.value)}>
          <option value="">{t('gifts.custom.choose')}</option>
          {OCCASIONS.map((o) => <option key={o} value={o}>{t(`gifts.occasions.${o}`)}</option>)}
        </Select>
        {chosen ? (
          <p className="text-sm text-charcoal-700 sm:col-span-2" data-testid="selected-hamper-summary">
            {t('gifts.fromPrice', { price: inr(chosen.priceInr) })}
            {chosen.hamperContents?.length ? ` · ${chosen.hamperContents.map((c) => c.name).join(', ')}` : ''}
          </p>
        ) : (
          <div className="grid grid-cols-[1fr_auto] items-start gap-2 sm:col-span-2 sm:max-w-md">
            <Input {...field('budget')} type="number" inputMode="decimal" min="1" step="1" label={t('gifts.custom.budget')} required onChange={(e) => set('budget', e.target.value)} />
            <Select name="currency" label={t('gifts.custom.currency')} value={values.currency} onChange={(e) => set('currency', e.target.value)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
        )}

        <h3 className="mt-2 text-sm font-bold uppercase tracking-widest text-accent-700 sm:col-span-2">{t('gifts.custom.recipientHeading')}</h3>
        <Input {...field('recipientName')} label={t('gifts.custom.recipientName')} autoComplete="off" required maxLength={120} onChange={(e) => set('recipientName', e.target.value)} />
        <Input {...field('recipientPhone')} {...PHONE_INPUT} autoComplete="off" label={t('gifts.custom.recipientPhone')} required maxLength={25} onChange={(e) => set('recipientPhone', e.target.value)} />
        <div className="sm:col-span-2"><Input {...field('line1')} label={t('gifts.custom.line1')} autoComplete="off" required maxLength={200} onChange={(e) => set('line1', e.target.value)} /></div>
        <div className="sm:col-span-2"><Input {...field('line2')} label={t('gifts.custom.line2')} autoComplete="off" optional maxLength={200} onChange={(e) => set('line2', e.target.value)} /></div>
        <Input {...field('city')} label={t('gifts.custom.city')} autoComplete="off" required maxLength={100} onChange={(e) => set('city', e.target.value)} />
        <Input {...field('region')} label={t('gifts.custom.region')} autoComplete="off" required maxLength={100} onChange={(e) => set('region', e.target.value)} />
        <Input {...field('postalCode')} label={t('gifts.custom.postalCode')} autoComplete="off" required maxLength={20} onChange={(e) => set('postalCode', e.target.value)} />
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

        <h3 className="mt-2 text-sm font-bold uppercase tracking-widest text-accent-700 sm:col-span-2">{t('gifts.custom.deliveryHeading')}</h3>
        <Input {...field('deliveryDate')} type="date" min={minDate} label={t('gifts.custom.deliveryDate')} hint={abroad ? t('gifts.custom.deliveryHintAbroad', { date: minDate }) : t('gifts.custom.deliveryHint', { days: config.giftMinLeadDays })} required onChange={(e) => set('deliveryDate', e.target.value)} />
        <div className="sm:col-span-2">
          <Textarea name="cardMessage" label={t('gifts.custom.cardMessage')} hint={t('gifts.custom.cardMessageHint')} optional maxLength={500} rows={3} value={values.cardMessage} onChange={(e) => set('cardMessage', e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <Textarea name="message" label={t('gifts.custom.message')} hint={t('gifts.custom.messageHint')} optional maxLength={3000} rows={4} value={values.message} onChange={(e) => set('message', e.target.value)} />
        </div>
        {/* Honeypot for bots — hidden from people and assistive technology. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
        <div className="sm:col-span-2">
          <Checkbox
            name="consent"
            checked={values.consent}
            onChange={(e) => set('consent', e.target.checked)}
            aria-invalid={!!errors.consent || undefined}
            label={
              <>
                {privacy[0]}
                <Link href="/legal/privacy/" className="font-semibold text-navy-800 underline" target="_blank" rel="noopener">{t('site.quote.privacyPolicy')}</Link>
                {privacy[1]}
              </>
            }
          />
          {errors.consent && <p className="mt-1 text-xs font-semibold text-[#7A3522]">{errors.consent}</p>}
        </div>
        {failure && <div className="sm:col-span-2"><Alert tone="error">{failure}</Alert></div>}
        {session.state !== 'in' && captcha.element}
        <div className="sm:col-span-2"><Button type="submit" loading={busy}>{t('gifts.custom.submit')}</Button></div>
      </form>
    </div>
  );
}
