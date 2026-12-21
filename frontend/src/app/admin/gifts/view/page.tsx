'use client';

import { GIFT_ORDER_STATUSES, GIFT_ORDER_TRANSITIONS, type AuditLogEntry, type GiftOrder, type Quotation, countryLabel } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { GiftCardPreview } from '@/components/account/GiftCardPreview';
import { JobCosting } from '@/components/admin/JobCosting';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { QuotationBuilder } from '@/components/admin/QuotationBuilder';
import { quotationHref } from '@/components/admin/quotation-links';
import { AdminLink, JsonDiff, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, DataTable, DefinitionList, ErrorState, Input, Loading, PageHeader, Select, StatusBadge, Td } from '@/components/ui';
import { RestrictionNotice } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { date, inCurrency, inr } from '@/lib/format';

type Detail = GiftOrder & {
  customer?: { userId: string; fullName: string; email: string; preferredCurrency: string };
  hamperContents: { name: string; quantity: string }[];
  shippingEstimate?: { amountInr: number; carrierName: string };
  quotations: Quotation[];
  audit: AuditLogEntry[];
};

/** Statuses set by quotations/payments are never offered for manual selection. */
const AUTOMATIC = ['QUOTATION_SENT', 'PENDING_PAYMENT', 'PAID'];

function GiftAdmin() {
  const id = useSearchParams().get('id');
  const { can } = useAdmin();
  const { data: g, error, loading, reload } = useAdminApi<Detail>(id ? `/admin/gift-orders/${id}` : null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (loading) return <Loading />;
  if (error || !g) return <ErrorState error={error} onRetry={reload} />;
  const next = GIFT_ORDER_TRANSITIONS[g.status].filter((s) => !AUTOMATIC.includes(s));
  const r = g.recipient;

  async function update(body: Record<string, unknown>) {
    try {
      await adminApi(`/admin/gift-orders/${g!.id}`, { method: 'PATCH', body: { expectedVersion: g!.version, ...body } });
      setMsg({ tone: 'success', text: 'Gift order updated.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  return (
    <>
      <PageHeader title={`Gift ${g.giftOrderNumber}`} intro={`${g.mode === 'LOCAL' ? 'Delivery within India' : 'International'} · ordered by ${g.customer?.fullName ?? g.userId}`} actions={<StatusBadge entity="gift" status={g.status} />} />
      <div className="mb-6"><JobCosting jobType="GIFT_ORDER" jobId={g.id} /></div>
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <h2 className="mb-3 font-bold">Packing list — {g.quantity} × {g.productName}</h2>
            <ul className="grid gap-1 text-sm sm:grid-cols-2">
              {g.hamperContents.map((c) => <li key={c.name} className="flex justify-between border-b border-charcoal-900/5 py-1"><span>☐ {c.name}</span><span className="text-charcoal-600">{c.quantity}</span></li>)}
            </ul>
            {g.hidePrices && <p className="mt-3 text-sm font-semibold text-earth-clay">Gift receipt: do NOT include prices or invoices in the parcel.</p>}
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Recipient & delivery</h2>
            <DefinitionList rows={[
              ['Recipient', `${r.name} · ${r.phone}${r.email ? ` · ${r.email}` : ''}`],
              ['Address', `${r.line1}${r.line2 ? `, ${r.line2}` : ''}, ${r.city} ${r.region} ${r.postalCode}, ${countryLabel(r.country)}`],
              ['Preferred delivery', g.preferredDeliveryDate ? date(g.preferredDeliveryDate) : 'Not specified'],
              ['Instructions', g.specialInstructions],
              ...(g.status === 'REQUESTED' || g.budget || g.requestDetails ? ([['Budget', g.budget ? `${g.budget.amount} ${g.budget.currency}` : 'Not given'], ['Customer request', g.requestDetails]] as [string, string | undefined][]) : []),
              ['Price', g.status === 'REQUESTED' ? 'To be quoted' : g.mode === 'LOCAL' ? `${inr(g.unitPriceInr * g.quantity)} + ${inr(g.deliveryFeeInr)} delivery` : `${inr(g.unitPriceInr * g.quantity)} + quoted shipping`],
              ['Shipping estimate', g.shippingEstimate ? `${inr(g.shippingEstimate.amountInr)} · ${g.shippingEstimate.carrierName}` : undefined],
              ['Carrier / tracking', g.trackingNumber ? `${g.carrierCode ?? ''} ${g.trackingNumber}` : undefined],
            ]} />
            {g.restrictionWarnings.length > 0 && (
              <div className="mt-4"><RestrictionNotice restrictions={{ flags: g.restrictionWarnings, blockingFlags: [], warningKeys: g.restrictionWarnings.map((f) => `restriction.warning.${f}`).filter((k) => t(k) !== k), canProceed: true }} /></div>
            )}
          </Card>
          {can('quotations:write') && g.mode === 'INTERNATIONAL' && g.status === 'QUOTATION_PENDING' && (
            <QuotationBuilder
              subjectType="GIFT_ORDER"
              subjectId={g.id}
              defaultCurrency={g.customer?.preferredCurrency ?? 'INR'}
              suggestedProductInr={g.unitPriceInr * g.quantity}
              suggestedShippingInr={g.shippingEstimate?.amountInr}
              onDone={() => { setMsg({ tone: 'success', text: 'Quotation saved.' }); void reload(); }}
            />
          )}
          {g.quotations.length > 0 && (
            <Card>
              <h2 className="mb-3 font-bold">Quotations</h2>
              <ul className="space-y-2 text-sm">
                {g.quotations.map((q) => (
                  <li key={q.id} className="flex items-center justify-between gap-2">
                    <AdminLink href={quotationHref(q.id)}>{q.quotationNumber}</AdminLink> <StatusBadge entity="quotation" status={q.status} /> <b>{inCurrency(q.totalDisplay, q.displayCurrency)}</b>
                    {q.status === 'DRAFT' && can('quotations:write') && <Button variant="secondary" onClick={async () => { await adminApi(`/admin/quotations/${q.id}/send`, { body: {} }); void reload(); }}>Send</Button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          <div>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-charcoal-600">Greeting card to print</h2>
            <GiftCardPreview to={r.name} message={g.giftMessage ?? ''} from={g.senderName} occasion={g.occasion ? t(`gifts.occasions.${g.occasion}`) : undefined} />
            <Button variant="secondary" className="mt-3" onClick={() => window.print()}>Print</Button>
          </div>
          {can('shipments:write') && next.length > 0 && (
            <Card>
              <h2 className="mb-3 font-bold">Update status</h2>
              <form className="space-y-3" key={g.version} onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void update({ status: f.get('status'), carrierCode: f.get('carrierCode') || undefined, trackingNumber: f.get('trackingNumber') || undefined, cancelledReason: f.get('reason') || undefined });
              }}>
                <Select name="status" label="Move to" defaultValue={next[0]}>
                  {GIFT_ORDER_STATUSES.filter((s) => next.includes(s)).map((s) => <option key={s} value={s}>{t(`status.gift.${s}`)}</option>)}
                </Select>
                <Input name="carrierCode" label="Carrier" defaultValue={g.carrierCode} placeholder="e.g. BLUEDART, DHL, INDIA_POST" optional />
                <Input name="trackingNumber" label="Tracking number" defaultValue={g.trackingNumber} optional />
                <Input name="reason" label="Reason (if cancelling)" optional />
                <Button type="submit">Update</Button>
              </form>
              <p className="mt-3 text-xs text-charcoal-600">Quotation and payment statuses change automatically.</p>
            </Card>
          )}
          {g.customer && <AdminLink href={`/admin/customers/view/?id=${g.customer.userId}`}>Customer profile →</AdminLink>}
        </div>
      </div>
      <h2 className="mb-3 mt-8 font-bold">Audit trail</h2>
      <DataTable head={['When', 'Actor', 'Action', 'Before', 'After']}>
        {g.audit.map((a) => <tr key={a.id}><Td>{date(a.timestamp, true)}</Td><Td>{a.actorEmail ?? a.actorType}</Td><Td>{a.action}</Td><Td><JsonDiff value={a.previousValue} /></Td><Td><JsonDiff value={a.newValue} /></Td></tr>)}
      </DataTable>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="shipments:read"><Suspense fallback={<Loading />}><GiftAdmin /></Suspense></RequirePermission>;
}
