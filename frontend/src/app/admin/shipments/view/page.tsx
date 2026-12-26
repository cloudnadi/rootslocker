'use client';

import { SHIPMENT_STATUSES, SHIPMENT_TRANSITIONS, canPrintShipmentLabel, pickupChargesOf, type LinkedShoppingRequest, type Quotation, type ShipmentStatus, type UserProfile, countryLabel } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { ShipmentDetail } from '@/components/account/types';
import { DeleteRecordPanel } from '@/components/admin/DeleteRecordPanel';
import { JobCosting } from '@/components/admin/JobCosting';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { QuotationBuilder } from '@/components/admin/QuotationBuilder';
import { quotationHref } from '@/components/admin/quotation-links';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, DefinitionList, ErrorState, Input, Loading, PageHeader, Select, StatusBadge, Textarea } from '@/components/ui';
import { MilestoneTimeline, RestrictionNotice } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { date, dims, inCurrency, inr, weight } from '@/lib/format';

type Detail = ShipmentDetail & {
  customer?: UserProfile;
  quotations: Quotation[];
  /** Shopping requests whose goods are in this shipment. */
  shoppingRequests: LinkedShoppingRequest[];
  /** Next statuses that cannot be chosen now, with the reason (the quotation is not approved, the payment is not recorded). */
  statusBlockers?: Partial<Record<ShipmentStatus, string>>;
};

function ShipmentAdmin() {
  const id = useSearchParams().get('id');
  const { can } = useAdmin();
  const { data: s, error, loading, reload } = useAdminApi<Detail>(id ? `/admin/shipments/${id}` : null);
  const carriers = useAdminApi<{ code: string; name: string; enabled: boolean; serviceLevels: { code: string; name: string }[] }[]>('/admin/carriers');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (loading) return <Loading />;
  if (error || !s) return <ErrorState error={error} onRetry={reload} />;
  const blockers = s.statusBlockers ?? {};
  const next = SHIPMENT_TRANSITIONS[s.status].filter((x) => !blockers[x]);
  const active = s.quotations.find((q) => q.id === s.activeQuotationId);
  // Moved on by hand before the quotation was approved: there is no order, payment or invoice until it is.
  const unapproved = active?.status === 'SENT' && !['PREPARING', 'QUOTATION_PENDING', 'CANCELLED'].includes(s.status) ? active : undefined;
  const d = s.destinationAddress;

  async function update(body: Record<string, unknown>) {
    try {
      await adminApi(`/admin/shipments/${s!.id}`, { method: 'PATCH', body: { expectedVersion: s!.version, ...body } });
      setMsg({ tone: 'success', text: 'Shipment updated.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  return (
    <>
      <PageHeader title={`Shipment ${s.shipmentNumber}`} intro={s.customer ? `${s.customer.fullName} · ${s.lockerId}` : s.lockerId} actions={<div className="flex items-center gap-3">{canPrintShipmentLabel(s.status) && <AdminLink href={`/admin/shipments/label/?id=${s.id}`}>Print shipping label</AdminLink>}<StatusBadge entity="shipment" status={s.status} /></div>} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {unapproved && (
        <div className="mb-4"><Alert tone="warning" title={`Quotation ${unapproved.quotationNumber} was never approved`}>This shipment was moved on without it, so there is no order, payment or invoice. If the customer agreed or paid directly, <AdminLink href={quotationHref(unapproved.id)}>open the quotation</AdminLink> and use &ldquo;Approve for the customer&rdquo;.</Alert></div>
      )}
      <div className="mb-6"><JobCosting jobType="SHIPMENT" jobId={s.id} /></div>
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <DefinitionList rows={[
              ['Destination', `${d.name}, ${d.line1}${d.line2 ? `, ${d.line2}` : ''}, ${d.city} ${d.region} ${d.postalCode}, ${countryLabel(d.country)} · ${d.phone}`],
              ['Items weight', weight(s.totalWeightGrams)], ['Packed weight', weight(s.packedWeightGrams)], ['Packed dimensions', dims(s.packedDimensions)],
              ['Repacking', s.repackOptions ? [s.repackOptions.removeSellerBoxes && 'Remove seller boxes', s.repackOptions.fragileItemIds.length > 0 && `Extra protection for ${s.repackOptions.fragileItemIds.length} fragile item${s.repackOptions.fragileItemIds.length === 1 ? '' : 's'}`, s.repackOptions.giftPreparation && 'Gift preparation'].filter(Boolean).join(' · ') + ` (customer was shown ${inr(s.repackOptions.estimatedFeeInr)}; weight may change ${s.repackOptions.estimatedWeightDeltaGrams.min} to ${s.repackOptions.estimatedWeightDeltaGrams.max} g)` : s.repackRequested ? 'Yes (older request)' : 'No'], ['Speed asked for', s.servicePreference ? s.servicePreference.charAt(0) + s.servicePreference.slice(1).toLowerCase() : undefined], ['Insurance interest', s.insuranceInterest ? 'Yes' : undefined], ['Customer notes', s.customerNotes],
              ['System estimate', s.estimate ? `${inr(s.estimate.amountInr)} (${s.estimate.carrierCode})${s.estimate.handlingFeeInr !== undefined ? ` + handling ${inr(s.estimate.handlingFeeInr)}` : ''}` : 'No rate card'],
              ['Carrier', s.carrierName], ['Tracking', s.trackingNumber],
            ]} />
            {s.restrictionWarnings.length > 0 && <div className="mt-4"><RestrictionNotice restrictions={{ flags: s.restrictionWarnings, blockingFlags: [], warningKeys: s.restrictionWarnings.map((f) => `restriction.warning.${f}`).filter((k) => t(k) !== k), canProceed: true }} /></div>}
          </Card>
          {s.requestSource && (
            <Card>
              <h2 className="mb-3 font-bold">Requested on behalf of the customer</h2>
              <DefinitionList rows={[
                ['Requested via', 'Admin'],
                ['Requested by', s.createdByStaff?.email ?? s.createdByStaff?.id],
                ['Requested at', date(s.createdAt, true)],
              ]} />
            </Card>
          )}
          <Card>
            <h2 className="mb-3 font-bold">Items</h2>
            <ul className="divide-y divide-charcoal-900/5 text-sm">
              {s.items.map((i) => <li key={i.id} className="flex justify-between py-2"><AdminLink href={`/admin/lockers/item/?id=${i.id}`}>{i.productName}</AdminLink><span>{weight(i.weightGrams)} · {t(`status.lockerItem.${i.status}`)}</span></li>)}
            </ul>
          </Card>
          {s.shoppingRequests.length > 0 && (
            <Card>
              <h2 className="mb-3 font-bold">Shopping requests in this shipment</h2>
              <ul className="divide-y divide-charcoal-900/5 text-sm">
                {s.shoppingRequests.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3 py-2">
                    <div>
                      <AdminLink href={`/admin/shopping-requests/view/?id=${r.id}`}>{r.requestNumber}</AdminLink>
                      <p className="text-charcoal-600">{r.itemNames.join(', ')}</p>
                      {r.otherShipments.length > 0 && <p className="text-xs text-charcoal-600">Also in {r.otherShipments.map((o, n) => <span key={o.id}>{n > 0 && ', '}<AdminLink href={`/admin/shipments/view/?id=${o.id}`}>{o.shipmentNumber}</AdminLink></span>)}</p>}
                    </div>
                    <StatusBadge entity="shopping" status={r.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {can('quotations:write') && ['PREPARING', 'QUOTATION_PENDING'].includes(s.status) && (
            <QuotationBuilder subjectType="SHIPMENT" subjectId={s.id} pickupPreset={pickupChargesOf(s.items)} repackPreset={s.repackOptions ? { removeSellerBoxes: s.repackOptions.removeSellerBoxes || undefined, fragileItems: s.repackOptions.fragileItemIds.length, giftPreparation: s.repackOptions.giftPreparation } : s.repackRequested ? { removeSellerBoxes: true, fragileItems: 0, giftPreparation: false } : undefined} defaultCurrency={s.customer?.preferredCurrency ?? 'INR'} suggestedShippingInr={s.estimate?.amountInr} onDone={() => { setMsg({ tone: 'success', text: 'Quotation saved.' }); void reload(); }} />
          )}
          {can('shipments:write') && (
            <Card>
              <h2 className="mb-4 font-bold">Packing & carrier</h2>
              <form className="grid gap-4 md:grid-cols-3" key={s.version} onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const n = (k: string) => (f.get(k) ? Number(f.get(k)) : undefined);
                const l = n('length'), w = n('width'), h = n('height');
                void update({
                  packedWeightGrams: n('packedWeightGrams'),
                  packedDimensions: l && w && h ? { lengthCm: l, widthCm: w, heightCm: h } : undefined,
                  carrierCode: f.get('carrierCode') || undefined,
                  serviceLevel: f.get('serviceLevel') || undefined,
                  trackingNumber: f.get('trackingNumber') || undefined,
                });
              }}>
                <Input name="packedWeightGrams" type="number" label="Packed weight (g)" defaultValue={s.packedWeightGrams} optional />
                <Input name="length" type="number" step="0.1" label="Length (cm)" defaultValue={s.packedDimensions?.lengthCm} optional />
                <Input name="width" type="number" step="0.1" label="Width (cm)" defaultValue={s.packedDimensions?.widthCm} optional />
                <Input name="height" type="number" step="0.1" label="Height (cm)" defaultValue={s.packedDimensions?.heightCm} optional />
                <Select name="carrierCode" label="Carrier" defaultValue={s.carrierCode ?? ''}>
                  <option value="">—</option>
                  {carriers.data?.filter((c) => c.enabled).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </Select>
                <Input name="serviceLevel" label="Service level" defaultValue={s.serviceLevel} optional />
                <div className="md:col-span-2"><Input name="trackingNumber" label="Tracking number" defaultValue={s.trackingNumber} optional /></div>
                <div className="md:col-span-3"><Button type="submit" variant="secondary">{t('common.save')}</Button></div>
              </form>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          {can('shipments:write') && (next.length > 0 || Object.keys(blockers).length > 0) && (
            <Card>
              <h2 className="mb-3 font-bold">Update status</h2>
              {Object.entries(blockers).map(([status, reason]) => (
                <div key={status} className="mb-3"><Alert title={`Not ready for "${t(`status.shipment.${status}`)}"`}>{reason}{active?.status === 'SENT' && <> <AdminLink href={quotationHref(active.id)}>Open {active.quotationNumber}</AdminLink></>}</Alert></div>
              ))}
              {next.length > 0 && <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void update({ status: f.get('status'), eventDescription: f.get('desc') || undefined, eventLocation: f.get('loc') || undefined, eventVisibleToCustomer: f.get('visible') === 'on' }); }}>
                <Select key={s.version} name="status" label="Move to" defaultValue={Object.keys(blockers).length ? '' : next[0]} required>
                  {Object.keys(blockers).length > 0 && <option value="">Choose…</option>}
                  {SHIPMENT_STATUSES.filter((x) => next.includes(x)).map((x) => <option key={x} value={x}>{t(`status.shipment.${x}`)}</option>)}
                </Select>
                <Input name="desc" label="Note on this step" optional />
                <Input name="loc" label="Location" optional />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="visible" className="h-4 w-4" /> {t('admin.visibleToCustomer')}</label>
                <Button type="submit">Update</Button>
              </form>}
              <p className="mt-3 text-xs text-charcoal-600">Payment status moves automatically when Finance records the payment.</p>
            </Card>
          )}
          {can('shipments:write') && (
            <Card>
              <h2 className="mb-3 font-bold">Add tracking event</h2>
              <form className="space-y-3" onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                try {
                  await adminApi(`/admin/shipments/${s.id}/tracking-events`, { body: { description: f.get('description'), location: f.get('location') || undefined, customerVisible: f.get('visible') === 'on' } });
                  form.reset();
                  void reload();
                } catch (err) {
                  setMsg({ tone: 'error', text: errorText(err) });
                }
              }}>
                <Textarea name="description" label="Description" rows={2} required />
                <Input name="location" label="Location" optional />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="visible" className="h-4 w-4" /> {t('admin.visibleToCustomer')}</label>
                <Button type="submit" variant="secondary">Add event</Button>
              </form>
            </Card>
          )}
          <Card>
            <h2 className="mb-3 font-bold">Timeline</h2>
            <MilestoneTimeline timeline={s.timeline} />
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Quotations</h2>
            <ul className="space-y-2 text-sm">
              {s.quotations.map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-2">
                  <AdminLink href={quotationHref(q.id)}>{q.quotationNumber}</AdminLink> <StatusBadge entity="quotation" status={q.status} /> <b>{inCurrency(q.totalDisplay, q.displayCurrency)}</b>
                  {q.status === 'DRAFT' && can('quotations:write') && <Button variant="secondary" onClick={async () => { await adminApi(`/admin/quotations/${q.id}/send`, { body: {} }); void reload(); }}>Send</Button>}
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Events</h2>
            <ul className="space-y-2 text-xs">{s.events.map((e) => <li key={e.id}>{date(e.occurredAt, true)} — {e.description} {e.location && `(${e.location})`}</li>)}</ul>
          </Card>
          {can('records:delete') && <DeleteRecordPanel kind="shipment" id={s.id} shipmentNumber={s.shipmentNumber} />}
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="shipments:read"><Suspense fallback={<Loading />}><ShipmentAdmin /></Suspense></RequirePermission>;
}
