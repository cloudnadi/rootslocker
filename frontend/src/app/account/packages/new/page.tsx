'use client';

import Link from 'next/link';
import { MAX_PACKAGES_PER_SUBMISSION, isNotShippable } from '@rootslocker/shared';
import { useRef, useState } from 'react';
import { ItemShipCheckField, NotShippableConfirm, flaggedFromError, useShipCheckDestination, type ChosenShipCheck } from '@/components/ship-check/ItemShipCheck';
import { Alert, Button, Card, Input, LinkButton, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, uploadToPresignedUrl } from '@/lib/api';
import { usePublicConfig } from '@/lib/public-config';
import { emptyPackage, invoiceFileError, packagePayload, type PackageDraft } from '@/lib/packages';

const f = 'locker.fields';

function InvoiceField({ index, value, onChange }: { index: number; value?: { key: string; name: string }; onChange: (v?: { key: string; name: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const hintId = `invoice-hint-${index}`;
  const errId = `invoice-error-${index}`;

  async function pick(file?: File) {
    if (!file) return;
    const bad = invoiceFileError(file);
    if (bad) return setError(t(`locker.package.${bad === 'type' ? 'invoiceBadType' : bad === 'size' ? 'invoiceTooBig' : 'invoiceEmpty'}`));
    setError(undefined);
    setBusy(true);
    try {
      const presigned = await api<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>('/me/uploads/invoice', { body: { contentType: file.type, contentLength: file.size } });
      await uploadToPresignedUrl(presigned, file);
      onChange({ key: presigned.key, name: file.name });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold text-charcoal-900" id={`invoice-label-${index}`}>{t(`${f}.invoice`)} <span className="font-normal text-charcoal-500">({t('common.optional')})</span></span>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={input} id={`invoice-${index}`} type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-labelledby={`invoice-label-${index}`} aria-describedby={error ? errId : hintId} aria-invalid={!!error || undefined} onChange={(e) => void pick(e.target.files?.[0])} />
        <Button type="button" variant="secondary" loading={busy} onClick={() => input.current?.click()}>{busy ? t('locker.package.invoiceUploading') : t('locker.package.invoiceChoose')}</Button>
        {value && (
          <span className="text-sm text-charcoal-800" data-testid="invoice-attached">
            {t('locker.package.invoiceAttached', { name: value.name })}{' '}
            <button type="button" className="font-semibold text-navy-800 underline underline-offset-2" onClick={() => onChange(undefined)}>{t('locker.package.invoiceRemove')}</button>
          </span>
        )}
      </div>
      {error ? <p id={errId} role="alert" className="text-xs font-semibold text-[#7A3522]">{error}</p> : <p id={hintId} className="text-xs text-charcoal-600">{t(`${f}.invoiceHint`)}</p>}
    </div>
  );
}

export default function ExpectedPackagePage() {
  const [drafts, setDrafts] = useState<PackageDraft[]>([emptyPackage()]);
  const [checks, setChecks] = useState<(ChosenShipCheck | undefined)[]>([undefined]);
  const [saved, setSaved] = useState<number>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const destination = useShipCheckDestination();
  const { config } = usePublicConfig();
  const couriers = config.couriers.filter((c) => c.enabled);

  const update = (i: number, patch: Partial<PackageDraft>) => setDrafts((s) => s.map((d, n) => (n === i ? { ...d, ...patch } : d)));
  const setCheck = (i: number, c?: ChosenShipCheck) => setChecks((s) => s.map((x, n) => (n === i ? c : x)));
  const prohibited = drafts.flatMap((d, i) => (isNotShippable(checks[i]?.status) ? [d.productDescription || `${t('locker.package.heading', { n: i + 1 })}`] : []));

  function add() {
    if (drafts.length >= MAX_PACKAGES_PER_SUBMISSION) return;
    setDrafts((s) => [...s, emptyPackage()]);
    setChecks((s) => [...s, undefined]);
  }
  function remove(i: number) {
    setDrafts((s) => s.filter((_, n) => n !== i));
    setChecks((s) => s.filter((_, n) => n !== i));
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ items: unknown[] }>('/me/packages/bulk', {
        body: { packages: drafts.map((d, i) => packagePayload(d, checks[i])), acknowledgeShipCheck: acknowledged || undefined },
      });
      setSaved(res.items.length);
    } catch (err) {
      const flagged = flaggedFromError(err);
      if (flagged) {
        setChecks((s) => s.map((c, i) => flagged.get(i) ?? c));
        setAcknowledged(false);
      } else setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  if (saved) {
    return (
      <Alert tone="success" title={saved === 1 ? t('locker.expectedSaved') : t('locker.expectedSavedMany', { count: saved })}>
        <LinkButton href="/account/locker/" variant="secondary" className="mt-3">{t('locker.title')}</LinkButton>
      </Alert>
    );
  }
  return (
    <>
      <PageHeader title={t('locker.expectedTitle')} intro={t('locker.expectedIntro')} />
      <p className="mb-4 text-sm text-muted">{t('help.prohibitedHint')} <Link href="/prohibited-items/" className="font-semibold text-navy-800 underline underline-offset-2">{t('help.prohibitedLink')}</Link></p>
      <form onSubmit={submit} className="space-y-5">
        {drafts.map((d, i) => (
          <Card key={i} className="relative">
            <fieldset className="grid gap-4 sm:grid-cols-2" data-testid="package-form">
              <legend className="mb-3 flex w-full items-center justify-between gap-3 font-display text-lg font-semibold text-navy-900">
                <span>{t('locker.package.heading', { n: i + 1 })}</span>
                {drafts.length > 1 && (
                  <button type="button" onClick={() => remove(i)} className="text-sm font-semibold text-[#7A3522] underline underline-offset-2" aria-label={t('locker.package.remove', { n: i + 1 })}>{t('locker.package.remove', { n: i + 1 })}</button>
                )}
              </legend>
              <Input name={`seller-${i}`} label={t(`${f}.seller`)} required maxLength={120} placeholder="Amazon India, Myntra…" value={d.seller} onChange={(e) => update(i, { seller: e.target.value })} />
              <Input name={`orderNumber-${i}`} label={t(`${f}.orderReference`)} optional maxLength={100} value={d.orderNumber} onChange={(e) => update(i, { orderNumber: e.target.value })} />
              <Input name={`trackingNumber-${i}`} label={t(`${f}.trackingNumber`)} optional maxLength={100} value={d.trackingNumber} onChange={(e) => update(i, { trackingNumber: e.target.value })} />
              <Select name={`courier-${i}`} label={t(`${f}.courier`)} optional value={d.courier} onChange={(e) => update(i, { courier: e.target.value })}>
                <option value="">{t(`${f}.courierPlaceholder`)}</option>
                {couriers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </Select>
              <Input name={`expectedDeliveryDate-${i}`} type="date" label={t(`${f}.expectedDeliveryDate`)} optional value={d.expectedDeliveryDate} onChange={(e) => update(i, { expectedDeliveryDate: e.target.value })} />
              <Input name={`packageCount-${i}`} type="number" min="1" max="20" label={t(`${f}.packageCount`)} value={d.packageCount} onChange={(e) => update(i, { packageCount: e.target.value })} />
              <div className="sm:col-span-2">
                <Textarea name={`productDescription-${i}`} label={t(`${f}.productDescription`)} required maxLength={300} rows={3} value={d.productDescription} onChange={(e) => { update(i, { productDescription: e.target.value }); if (checks[i]) setCheck(i, undefined); }} />
              </div>
              <div className="sm:col-span-2"><ItemShipCheckField context="package" destination={destination} getProductText={() => d.productDescription} value={checks[i]} onChange={(c) => setCheck(i, c)} /></div>
              <Input name={`value-${i}`} type="number" min="0" step="1" label={`${t(`${f}.declaredValue`)} (INR)`} optional value={d.value} onChange={(e) => update(i, { value: e.target.value })} />
              <InvoiceField index={i} value={d.invoice} onChange={(invoice) => update(i, { invoice })} />
            </fieldset>
          </Card>
        ))}
        <div>
          <Button type="button" variant="secondary" onClick={add} disabled={drafts.length >= MAX_PACKAGES_PER_SUBMISSION}>{t('locker.package.addAnother')}</Button>
          {drafts.length >= MAX_PACKAGES_PER_SUBMISSION && <p className="mt-2 text-xs text-charcoal-600">{t('locker.package.limit', { max: MAX_PACKAGES_PER_SUBMISSION })}</p>}
        </div>
        <NotShippableConfirm items={prohibited} destination={destination} checked={acknowledged} onChange={setAcknowledged} />
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="submit" loading={busy} disabled={prohibited.length > 0 && !acknowledged}>{drafts.length > 1 ? t('locker.package.submitMany', { count: drafts.length }) : t('locker.package.submit')}</Button>
      </form>
    </>
  );
}
