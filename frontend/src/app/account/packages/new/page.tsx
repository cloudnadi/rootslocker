'use client';

import Link from 'next/link';
import { isNotShippable } from '@rootslocker/shared';
import { useRef, useState } from 'react';
import { ItemShipCheckField, NotShippableConfirm, flaggedFromError, useShipCheckDestination, type ChosenShipCheck } from '@/components/ship-check/ItemShipCheck';
import { Alert, Button, Card, Input, LinkButton, PageHeader, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';

export default function ExpectedPackagePage() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const f = 'locker.fields';
  const [check, setCheck] = useState<ChosenShipCheck>();
  const [acknowledged, setAcknowledged] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const destination = useShipCheckDestination();
  const description = () => String((formRef.current?.elements.namedItem('productDescription') as HTMLTextAreaElement | null)?.value ?? '');
  const prohibited = isNotShippable(check?.status) ? [description() || t(`${f}.productDescription`)] : [];

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const value = Number(d.get('value'));
    setBusy(true);
    setError(undefined);
    try {
      await api('/me/packages', {
        body: {
          seller: d.get('seller'),
          orderNumber: d.get('orderNumber') || undefined,
          trackingNumber: d.get('trackingNumber') || undefined,
          expectedDeliveryDate: d.get('expectedDeliveryDate') || undefined,
          productDescription: d.get('productDescription'),
          estimatedValue: value > 0 ? { amount: Math.round(value * 100), currency: 'INR' } : undefined,
          packageCount: Number(d.get('packageCount') || 1),
          shipCheck: check ? { hsCode: check.hsCode, category: check.category, confidence: check.confidence } : undefined,
          acknowledgeShipCheck: acknowledged || undefined,
        },
      });
      setDone(true);
    } catch (err) {
      const flagged = flaggedFromError(err);
      if (flagged) {
        setCheck(flagged.get(0));
        setAcknowledged(false);
      } else setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  if (done) return <Alert tone="success" title={t('locker.expectedSaved')}><LinkButton href="/account/locker/" variant="secondary" className="mt-3">{t('locker.title')}</LinkButton></Alert>;
  return (
    <>
      <PageHeader title={t('locker.expectedTitle')} intro={t('locker.expectedIntro')} />
      <p className="mb-4 text-sm text-muted">{t('help.prohibitedHint')} <Link href="/prohibited-items/" className="font-semibold text-navy-800 underline underline-offset-2">{t('help.prohibitedLink')}</Link></p>
      <Card>
        <form ref={formRef} onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <Input name="seller" label={t(`${f}.seller`)} required maxLength={120} placeholder="Amazon India, Myntra…" />
          <Input name="orderNumber" label={t(`${f}.orderReference`)} optional maxLength={100} />
          <Input name="trackingNumber" label={t(`${f}.trackingNumber`)} optional maxLength={100} />
          <Input name="expectedDeliveryDate" type="date" label={t(`${f}.expectedDeliveryDate`)} optional />
          <div className="sm:col-span-2"><Textarea name="productDescription" label={t(`${f}.productDescription`)} required maxLength={300} rows={3} onChange={() => check && setCheck(undefined)} /></div>
          <div className="sm:col-span-2"><ItemShipCheckField context="package" destination={destination} getProductText={description} value={check} onChange={setCheck} /></div>
          <Input name="value" type="number" min="0" step="1" label={`${t(`${f}.declaredValue`)} (INR)`} optional />
          <Input name="packageCount" type="number" min="1" max="20" defaultValue="1" label={t(`${f}.packageCount`)} />
          <div className="sm:col-span-2"><NotShippableConfirm items={prohibited} destination={destination} checked={acknowledged} onChange={setAcknowledged} /></div>
          {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
          <div className="sm:col-span-2"><Button type="submit" loading={busy} disabled={prohibited.length > 0 && !acknowledged}>{t('common.submit')}</Button></div>
        </form>
      </Card>
    </>
  );
}
