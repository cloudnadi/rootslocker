'use client';

import { NO_REPACK, isRepackSelected, type Address, type Dimensions, type RepackPreview, type RepackSelection } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, ErrorState, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { ChoiceGroup } from '@/components/site/ChoiceGroup';
import { NoItemsSelected } from '@/components/account/NoItemsSelected';
import { RepackOptions } from '@/components/account/RepackOptions';
import { RestrictionNotice, type RestrictionInfo } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { dims, inr, weight } from '@/lib/format';
import { shippingEffectText, weightRangeText } from '@/lib/repack-copy';

interface Estimate {
  country: string;
  itemCount: number;
  totalWeightGrams: number;
  estimatedDimensions?: Dimensions;
  packagingFeeInr: number;
  repackFeeInr: number;
  repack: RepackPreview;
  shippingOptions: { carrierName: string; amountInr: number; shippingChargeInr?: number; estimatedDays: { min: number; max: number } }[];
  restrictions: (RestrictionInfo & { itemId: string; productName: string })[];
}

/** One column of label and value, so the repacking lines have room in the narrow summary card. */
function SummaryList({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="space-y-3">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-semibold uppercase tracking-wider text-charcoal-600">{k}</dt>
          <dd className="mt-0.5 text-sm text-charcoal-900">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function NewShipment() {
  const router = useRouter();
  const itemsParam = useSearchParams().get('items') ?? '';
  const itemIds = useMemo(() => itemsParam.split(',').filter(Boolean), [itemsParam]);
  const addresses = useApi<{ items: Address[] }>('/me/addresses');
  const shipping = addresses.data?.items.filter((a) => a.type !== 'BILLING') ?? [];
  const [addressId, setAddressId] = useState<string>();
  const [estimate, setEstimate] = useState<Estimate>();
  const [repack, setRepack] = useState<RepackSelection>(NO_REPACK);
  const [servicePreference, setServicePreference] = useState<'EITHER' | 'ECONOMY' | 'EXPRESS'>('EITHER');
  const [insuranceInterest, setInsuranceInterest] = useState(false);
  const [ack, setAck] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const selectedAddress = shipping.find((a) => a.id === (addressId ?? shipping.find((x) => x.isDefault)?.id ?? shipping[0]?.id));

  // The estimate is asked again when the destination or the repacking choices change; the previous one stays on screen meanwhile.
  const repackKey = JSON.stringify(repack);
  useEffect(() => {
    if (!itemIds.length) return;
    let live = true;
    api<Estimate>('/me/shipping-estimate', { body: { itemIds, country: selectedAddress?.country, repackOptions: JSON.parse(repackKey) } })
      .then((e) => live && setEstimate(e))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : t('common.errorGeneric')));
    return () => {
      live = false;
    };
  }, [itemIds, selectedAddress?.country, repackKey]);

  // Opened without items (not from My Locker): an empty state or a pointer back, not an error.
  if (!itemIds.length) return <NoItemsSelected />;
  if (addresses.loading || !estimate) return error ? <ErrorState error={{ message: error }} /> : <Loading />;
  const warnings = estimate.restrictions.some((r) => r.warningKeys.length);
  const blocked = estimate.restrictions.some((r) => !r.canProceed);

  async function submit() {
    if (!selectedAddress) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ shipment?: { id: string }; requiresAcknowledgement?: boolean }>('/me/consolidations', {
        body: { itemIds, addressId: selectedAddress.id, repack: repack.removeSellerBoxes, repackOptions: repack, servicePreference, insuranceInterest, notes: notes || undefined, acknowledgeWarnings: ack },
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
  const chosen = isRepackSelected(repack);
  const sel = estimate.repack.selected;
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
              <RepackOptions
                preview={estimate.repack}
                items={estimate.restrictions.map((r) => ({ id: r.itemId, productName: r.productName }))}
                selection={repack}
                weightKnown={estimate.totalWeightGrams > 0}
                onChange={setRepack}
              />
              <Checkbox label={t('shipments.insuranceInterest')} checked={insuranceInterest} onChange={(e) => setInsuranceInterest(e.target.checked)} />
              <Textarea label={t('shipments.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} optional maxLength={1000} rows={3} />
            </div>
          </Card>
        </div>
        <Card className="h-fit">
          <SummaryList
            rows={[
              [t('shipments.totalWeight'), weight(estimate.totalWeightGrams)],
              [t('shipments.estimatedDimensions'), dims(estimate.estimatedDimensions)],
              ...(chosen ? ([[t('shipments.repackOptions.summaryWeight'), weightRangeText(sel.estimatedWeightGrams)]] as Array<[string, React.ReactNode]>) : []),
              [t('shipments.packaging'), inr(estimate.packagingFeeInr)],
              ...(chosen
                ? ([[t('shipments.repackOptions.summaryFees'), (
                    <span key="fees" className="block" data-testid="repack-fees">
                      {sel.lines.map((l) => (
                        <span key={l.option} className="flex justify-between gap-3"><span>{t(`shipments.repackChoice.${l.option}`, { count: l.quantity })}{l.from ? ` (${t('shipments.repackOptions.fromLabel')})` : ''}</span><span>{inr(l.amountInr)}</span></span>
                      ))}
                      <span className="mt-1 flex justify-between gap-3 font-semibold"><span>{t('common.total')}</span><span>{inr(sel.feeInr)}</span></span>
                    </span>
                  )]] as Array<[string, React.ReactNode]>)
                : []),
              [t('shipments.estimatedShipping'), cheapest ? `${inr(cheapest.shippingChargeInr ?? cheapest.amountInr)} · ${cheapest.carrierName}` : t('shipments.noEstimate')],
              ...(chosen && sel.shippingAmountInr ? ([[t('shipments.repackOptions.summaryShipping'), (
                <span key="ship" className="block" data-testid="repack-shipping-summary">
                  {sel.shippingAmountInr.min === sel.shippingAmountInr.max ? inr(sel.shippingAmountInr.min) : `${inr(sel.shippingAmountInr.min)} – ${inr(sel.shippingAmountInr.max)}`}
                  <span className="block text-xs font-normal text-charcoal-600">{shippingEffectText(sel.shippingDeltaInr)}</span>
                </span>
              )]] as Array<[string, React.ReactNode]>) : []),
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
