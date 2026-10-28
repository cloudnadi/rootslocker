'use client';

import Link from 'next/link';
import { useState } from 'react';
import { validateShipmentInput, type ShipmentEstimateInput } from '@rootslocker/shared';
import { Alert, Button, Checkbox, Input, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { track } from '@/lib/analytics';
import { api, ApiError } from '@/lib/api';
import { contactHref } from '@/lib/site';

type Status = { kind: 'idle' } | { kind: 'sent'; ref: string; email: string; acknowledged: boolean } | { kind: 'failed' };

/**
 * "Request a Confirmed Quote". Sends the calculator's shipment details plus contact details to
 * POST /public/quote-requests (stored for the team in Admin → Support). It never claims an
 * e-mail was sent: the backend does not send automatic confirmations.
 */
export function QuoteRequestForm({ shipment, onEditShipment }: { shipment: Partial<ShipmentEstimateInput>; onEditShipment: (field?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);

  // A confirmed quote needs the origin PIN, destination postcode and full dimensions.
  const shipmentIssues = [
    ...validateShipmentInput(shipment, { requireOriginPin: true, requirePostcode: true }),
    ...(!shipment.dimensionsCm ? [{ field: 'dimensionsCm', code: 'required' }] : []),
  ];
  const MISSING_LABEL: Record<string, string> = {
    originPin: t('site.calc.originPin'),
    destinationCountry: t('site.calc.destinationCountry'),
    destinationPostcode: t('site.quote.missingPostcode'),
    dimensionsCm: t('site.calc.dimensions'),
    lengthCm: t('site.calc.dimensions'),
    widthCm: t('site.calc.dimensions'),
    heightCm: t('site.calc.dimensions'),
    actualWeightKg: t('site.calc.weight'),
  };
  const FOCUS: Record<string, string> = { dimensionsCm: 'lengthCm' };
  // One entry per missing item, each with the calculator field to jump to.
  const missing = [...new Map(shipmentIssues.map((i) => [MISSING_LABEL[i.field] ?? t('site.calc.formTitle'), FOCUS[i.field] ?? i.field] as const)).entries()];

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const next: Record<string, string> = {};
    const name = String(f.get('name') ?? '').trim();
    const email = String(f.get('email') ?? '').trim();
    const description = String(f.get('contentsDescription') ?? '').trim();
    if (!name) next.name = t('site.calc.errors.required');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = t('site.quote.emailInvalid');
    if (!description) next.contentsDescription = t('site.calc.errors.required');
    if (!consent) next.consent = t('site.calc.errors.required');
    setErrors(next);
    if (Object.keys(next).length || shipmentIssues.length) return;

    setBusy(true);
    try {
      const res = await api<{ reference: string; acknowledgementSent?: boolean }>('/public/quote-requests', {
        realm: 'public',
        body: {
          ...shipment,
          name,
          email,
          phone: String(f.get('phone') ?? '').trim() || undefined,
          contentsDescription: description,
          notes: String(f.get('notes') ?? '').trim() || undefined,
          consent: true,
          website: String(f.get('website') ?? ''),
        },
      });
      setStatus({ kind: 'sent', ref: res.reference, email, acknowledged: !!res.acknowledgementSent });
      track('quote_request_submitted', { destination: shipment.destinationCountry ?? '', service: shipment.service ?? '' });
      form.reset();
      setConsent(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && err.details?.length) {
        setErrors(Object.fromEntries(err.details.map((d) => [d.path.split('.')[0]!, d.message])));
      } else {
        setStatus({ kind: 'failed' });
        track('quote_request_failed', { status: err instanceof ApiError ? err.status : 0 });
      }
    } finally {
      setBusy(false);
    }
  }

  if (status.kind === 'sent') {
    return (
      <div className="space-y-4">
        <Alert tone="success">{t('site.quote.success', { ref: status.ref, email: status.email })}</Alert>
        <p className="text-sm text-muted">{status.acknowledged ? t('site.quote.successEmailed') : t('site.quote.successNoEmail')}</p>
        <Button variant="secondary" onClick={() => setStatus({ kind: 'idle' })}>{t('site.quote.another')}</Button>
      </div>
    );
  }

  const consentParts = t('site.quote.consent').split('{{privacy}}');
  return (
    <form onSubmit={submit} noValidate className="space-y-5" aria-describedby="quote-intro">
      <p id="quote-intro" className="text-muted">{t('site.quote.intro')}</p>
      {missing.length > 0 && (
        <Alert tone="warning">
          <span className="block" data-testid="quote-missing">{t('site.quote.missing', { fields: missing.map(([label]) => label).join(', ') })}</span>
          <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {missing.map(([label, field]) => (
              <button key={label} type="button" onClick={() => onEditShipment(field)} className="font-semibold underline">{t('site.quote.fillIn', { field: label })}</button>
            ))}
          </span>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input name="name" label={t('site.quote.name')} autoComplete="name" required maxLength={120} error={errors.name} />
        <Input name="email" type="email" label={t('site.quote.email')} autoComplete="email" required maxLength={200} error={errors.email} />
        <Input name="phone" type="tel" label={t('site.quote.phone')} autoComplete="tel" maxLength={25} error={errors.phone} />
      </div>
      <Textarea name="contentsDescription" label={t('site.quote.contentsDescription')} hint={t('site.quote.contentsDescriptionHint')} required maxLength={1000} rows={3} error={errors.contentsDescription} />
      <Textarea name="notes" label={t('site.quote.notes')} maxLength={2000} rows={3} error={errors.notes} />
      {/* Honeypot: hidden from people and assistive technology. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <div>
        <Checkbox
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          aria-invalid={!!errors.consent || undefined}
          label={
            <>
              {consentParts[0]}
              <Link href="/legal/privacy/" className="font-semibold text-navy-800 underline" target="_blank" rel="noopener">{t('site.quote.privacyPolicy')}</Link>
              {consentParts[1]}
            </>
          }
        />
        {errors.consent && <p className="mt-1 text-xs font-semibold text-[#7A3522]">{errors.consent}</p>}
      </div>
      {status.kind === 'failed' && (
        <Alert tone="error">
          {t('site.quote.failure')}{' '}
          <a href={contactHref()} className="font-semibold underline">{t('site.quote.contactFallback')}</a>
        </Alert>
      )}
      <Button type="submit" loading={busy} className="px-7 py-3">{t('site.quote.submit')}</Button>
    </form>
  );
}
