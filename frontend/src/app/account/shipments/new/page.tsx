'use client';

import type { Address, Dimensions } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, DefinitionList, ErrorState, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { ChoiceGroup } from '@/components/site/ChoiceGroup';
import { RestrictionNotice, type RestrictionInfo } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { dims, inr, weight } from '@/lib/format';

interface Estimate {
  country: string;
  itemCount: number;
  totalWeightGrams: number;
  estimatedDimensions?: Dimensions;
  packagingFeeInr: number;
  repackFeeInr: number;
  shippingOptions: { carrierName: string; amountInr: number; estimatedDays: { min: number; max: number } }[];
  restrictions: (RestrictionInfo & { itemId: string; productName: string })[];
}

function NewShipment() {
  const router = useRouter();
  const itemsParam = useSearchParams().get('items') ?? '';
  const itemIds = useMemo(() => itemsParam.split(',').filter(Boolean), [itemsParam]);
  const addresses = useApi<{ items: Address[] }>('/me/addresses');
  const shipping = addresses.data?.items.filter((a) => a.type !== 'BILLING') ?? [];
  const [addressId, setAddressId] = useState<string>();
  const [estimate, setEstimate] = useState<Estimate>();
  const [repack, setRepack] = useState(false);
  const [servicePreference, setServicePreference] = useState<'EITHER' | 'ECONOMY' | 'EXPRESS'>('EITHER');
  const [insuranceInterest, setInsuranceInterest] = useState(false);
  const [ack, setAck] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const selectedAddress = shipping.find((a) => a.id === (addressId ?? shipping.find((x) => x.isDefault)?.id ?? shipping[0]?.id));

  useEffect(() => {
    if (!itemIds.length) return;
    api<Estimate>('/me/shipping-estimate', { body: { itemIds, country: selectedAddress?.country } })
      .then(setEstimate)
      .catch((e) => setError(e instanceof ApiError ? e.message : t('common.errorGeneric')));
  }, [itemIds, selectedAddress?.country]);

  if (!itemIds.length) return <ErrorState error={{ message: t('locker.selectForShipping') }} />;
  if (addresses.loading || !estimate) return error ? <ErrorState error={{ message: error }} /> : <Loading />;
  const warnings = estimate.restrictions.some((r) => r.warningKeys.length);
  const blocked = estimate.restrictions.some((r) => !r.canProceed);

  async function submit() {
    if (!selectedAddress) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ shipment?: { id: string }; requiresAcknowledgement?: boolean }>('/me/consolidations', {
        body: { itemIds, addressId: selectedAddress.id, repack, servicePreference, insuranceInterest, notes: notes || undefined, acknowledgeWarnings: ack },
      });
      if (res.shipment) router.push(`/account/shipments/view/?id=${res.shipment.id}&created=1`);
      else setError(t('shipments.acknowledge'));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  const cheapest = estimate.shippingOptions[0];
  return (
    <>
      <PageHeader title={t('shipments.newTitle')} intro={t('shipments.newIntro')} />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <h2 className="mb-3 font-bold">{t('shipments.selectedItems')} ({estimate.itemCount})</h2>
            <ul className="space-y-3">
              {estimate.restrictions.map((r) => (
                <li key={r.itemId}>
                  <p className="font-semibold">{r.productName}</p>
                  <RestrictionNotice restrictions={r} />
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">{t('shipments.destination')}</h2>
            {shipping.length ? (
              <Select label={t('shipments.destination')} value={selectedAddress?.id} onChange={(e) => setAddressId(e.target.value)}>
                {shipping.map((a) => <option key={a.id} value={a.id}>{[a.label, a.name, a.city, a.country].filter(Boolean).join(' · ')}</option>)}
              </Select>
            ) : (
              <Alert tone="warning"><Link className="font-semibold underline" href="/account/profile/">{t('shipments.addAddress')}</Link></Alert>
            )}
            <div className="mt-4 space-y-4">
              <ChoiceGroup
                legend={t('shipments.servicePreference')}
                name="servicePreference"
                value={servicePreference}
                onChange={setServicePreference}
                hint={t('shipments.servicePreferenceHint')}
                options={(['EITHER', 'ECONOMY', 'EXPRESS'] as const).map((v) => ({ value: v, label: t(`shipments.servicePreferenceOptions.${v}`) }))}
              />
              <Checkbox label={`${t('shipments.repack')} (+${inr(estimate.repackFeeInr)})`} checked={repack} onChange={(e) => setRepack(e.target.checked)} />
              <Checkbox label={t('shipments.insuranceInterest')} checked={insuranceInterest} onChange={(e) => setInsuranceInterest(e.target.checked)} />
              <Textarea label={t('shipments.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} optional maxLength={1000} rows={3} />
            </div>
          </Card>
        </div>
        <Card className="h-fit">
          <DefinitionList
            rows={[
              [t('shipments.totalWeight'), weight(estimate.totalWeightGrams)],
              [t('shipments.estimatedDimensions'), dims(estimate.estimatedDimensions)],
              [t('shipments.packaging'), inr(estimate.packagingFeeInr + (repack ? estimate.repackFeeInr : 0))],
              [t('shipments.estimatedShipping'), cheapest ? `${inr(cheapest.amountInr)} · ${cheapest.carrierName}` : t('shipments.noEstimate')],
            ]}
          />
          <p className="mt-4 text-xs text-charcoal-600">{t('shipments.estimateDisclaimer')}</p>
          {warnings && !blocked && <div className="mt-4"><Checkbox label={t('shipments.acknowledge')} checked={ack} onChange={(e) => setAck(e.target.checked)} /></div>}
          {error && <div className="mt-4"><Alert tone="error">{error}</Alert></div>}
          <Button className="mt-5 w-full" onClick={submit} loading={busy} disabled={!selectedAddress || blocked || (warnings && !ack)}>{t('shipments.submit')}</Button>
        </Card>
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><NewShipment /></Suspense>;
}
