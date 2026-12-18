'use client';

import { DUTY_DISCLAIMER, type DutyEstimate, type QuotationLine } from '@rootslocker/shared';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, Checkbox, Input, Select, Textarea } from '@/components/ui';
import { inr } from '@/lib/format';
import { adminApi, errorText, useAdminApi } from './common';

interface Carrier { code: string; name: string; enabled: boolean; serviceLevels: { code: string; name: string }[] }

/** The duty estimate the customer will see under the quotation total (from the packages' declared values). */
function DutyPreview({ duty }: { duty: DutyEstimate }) {
  const local = (n: number) => `${duty.currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <div className="mt-3 border-t border-charcoal-900/10 pt-3" data-testid="quotation-duty-preview">
      <p className="font-semibold">Import duty &amp; taxes at destination (shown to the customer, not charged)</p>
      {duty.status === 'NO_VALUE' && <p className="text-charcoal-700">No declared values on the packages, so no estimate. Add declared values to show one.</p>}
      {duty.status === 'INCLUDED' && <p className="text-charcoal-700">Included in the carrier’s price.</p>}
      {(duty.status === 'ESTIMATED' || duty.status === 'NONE_DUE') && (
        <>
          <ul className="mt-1 space-y-1">{duty.lines.map((l, i) => <li key={i} className="flex justify-between"><span>{l.label}</span><span>{local(l.amountLocal)} (≈ {inr(l.amountInr)})</span></li>)}</ul>
          <p className="mt-1 flex justify-between font-semibold"><span>{duty.status === 'ESTIMATED' ? 'Approx. paid by recipient' : 'Likely nothing due'}</span>{duty.status === 'ESTIMATED' && <span>{local(duty.totalLocal)} (≈ {inr(duty.totalInr)})</span>}</p>
          {duty.reasons.map((r) => <p key={r} className="text-xs text-charcoal-700">{r}</p>)}
        </>
      )}
      {duty.note && <p className="mt-1 text-xs text-charcoal-700">Staff note: {duty.note}</p>}
      <p className="mt-1 text-xs text-charcoal-600">{DUTY_DISCLAIMER}{duty.lastChecked ? ` Rates last checked ${duty.lastChecked}.` : ''}</p>
    </div>
  );
}

/**
 * Builds a quotation using the server-side pricing engine (preview → create DRAFT → send).
 * Amounts are entered in rupees and sent as paise. Nothing is charged here.
 */
export function QuotationBuilder({ subjectType, subjectId, suggestedProductInr, suggestedShippingInr, repackPreset, pickupPreset, onDone }: {
  subjectType: 'SHOPPING_REQUEST' | 'SHIPMENT' | 'GIFT_ORDER';
  subjectId: string;
  defaultCurrency?: string;
  suggestedProductInr?: number;
  suggestedShippingInr?: number;
  /** What the customer asked for when requesting repacking (shipments): pre-fills the repacking charges below. */
  repackPreset?: { removeSellerBoxes?: boolean; fragileItems: number; giftPreparation: boolean };
  /** Pickups staff arranged for the packages in this shipment: pre-fills the pickup count and the courier's charge. */
  pickupPreset?: { pickups: number; carrierInr: number };
  onDone: () => void;
}) {
  const isShipment = subjectType === 'SHIPMENT';
  const isGift = subjectType === 'GIFT_ORDER';
  const carriers = useAdminApi<Carrier[]>(isShipment ? '/admin/carriers' : null);
  const [v, setV] = useState({
    product: suggestedProductInr ? String(suggestedProductInr / 100) : '',
    domestic: '',
    pickupCarrier: pickupPreset?.carrierInr ? String(pickupPreset.carrierInr / 100) : '',
    intl: suggestedShippingInr ? String(suggestedShippingInr / 100) : '',
    storage: '',
    other: '',
    otherLabel: 'Other charges',
    discount: '',
    serviceOverride: '',
  });
  const [flags, setFlags] = useState({ service: subjectType === 'SHOPPING_REQUEST', handling: !isGift, packaging: isShipment, repack: !!repackPreset?.removeSellerBoxes, giftPreparation: !!repackPreset?.giftPreparation, shippingHandling: isShipment || isGift, estimatedIntl: subjectType === 'SHOPPING_REQUEST' });
  const [fragileItems, setFragileItems] = useState(String(repackPreset?.fragileItems ?? 0));
  const [localPickups, setLocalPickups] = useState(String(pickupPreset?.pickups ?? 0));
  const [carrier, setCarrier] = useState({ code: '', service: '', min: '', max: '' });
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<{ lines: QuotationLine[]; totalInr: number; dutyEstimate?: DutyEstimate }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const paise = (s: string) => (s ? Math.round(Number(s) * 100) : undefined);
  const pricing = {
    productValueInr: paise(v.product),
    applyServiceFee: flags.service,
    serviceFeeOverrideInr: paise(v.serviceOverride),
    domesticShippingInr: paise(v.domestic),
    applyHandlingFee: flags.handling,
    applyPackagingFee: flags.packaging,
    repack: flags.repack,
    fragileProtectionItems: Number(fragileItems) > 0 ? Number(fragileItems) : undefined,
    giftPreparation: flags.giftPreparation || undefined,
    localPickups: Number(localPickups) > 0 ? Math.floor(Number(localPickups)) : undefined,
    pickupCarrierInr: paise(v.pickupCarrier),
    applyShippingHandlingFee: flags.shippingHandling,
    storageFeeInr: paise(v.storage),
    internationalShippingInr: paise(v.intl),
    internationalShippingEstimated: flags.estimatedIntl,
    otherCharges: v.other ? [{ label: v.otherLabel || 'Other charges', amountInr: paise(v.other)! }] : undefined,
    discountInr: paise(v.discount),
  };
  // The subject lets the server add what it decides (Personal Shopper wording, price differences on a shipping quotation).
  // The chosen carrier too, so the preview uses its handling fee % and "duties included" setting, as the quotation will.
  const pricingKey = JSON.stringify({ ...pricing, ...(isShipment && carrier.code ? { carrierCode: carrier.code } : {}), subjectType, subjectId });

  useEffect(() => {
    const h = setTimeout(() => {
      adminApi<{ lines: QuotationLine[]; totalInr: number; dutyEstimate?: DutyEstimate }>('/admin/quotations/preview', { body: JSON.parse(pricingKey) })
        .then((p) => { setPreview(p); setError(undefined); })
        .catch((e) => setError(errorText(e)));
    }, 300);
    return () => clearTimeout(h);
  }, [pricingKey]);

  async function create(send: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const q = await adminApi<{ id: string }>('/admin/quotations', {
        body: {
          subjectType,
          subjectId,
          pricing,
          notesToCustomer: notes || undefined,
          ...(isShipment && carrier.code
            ? { carrierCode: carrier.code, serviceLevel: carrier.service || undefined, estimatedDeliveryDays: carrier.min && carrier.max ? { min: Number(carrier.min), max: Number(carrier.max) } : undefined }
            : {}),
        },
      });
      if (send) await adminApi(`/admin/quotations/${q.id}/send`, { body: {} });
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const num = (k: keyof typeof v, label: string) => (
    <Input label={label} type="number" min={0} step="0.01" value={v[k]} onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value }))} optional />
  );
  const selectedCarrier = carriers.data?.find((c) => c.code === carrier.code);

  return (
    <Card>
      <h2 className="mb-4 text-lg font-bold">Create quotation</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {!isShipment && num('product', isGift ? 'Hamper price (₹)' : 'Product price (₹)')}
        {subjectType === 'SHOPPING_REQUEST' && num('domestic', 'India domestic shipping (₹)')}
        {num('intl', 'International shipping (₹)')}
        {num('storage', 'Storage fees (₹)')}
        {num('other', 'Other charges (₹)')}
        <Input label="Other charges label" value={v.otherLabel} onChange={(e) => setV((s) => ({ ...s, otherLabel: e.target.value }))} optional />
        {num('discount', 'Discount (₹)')}
        {flags.service && num('serviceOverride', 'Override service fee (₹)')}
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        {subjectType === 'SHOPPING_REQUEST' && <Checkbox label="Personal shopping fee" checked={flags.service} onChange={(e) => setFlags((f) => ({ ...f, service: e.target.checked }))} />}
        <Checkbox label="Receiving fee per item (if configured)" checked={flags.handling} onChange={(e) => setFlags((f) => ({ ...f, handling: e.target.checked }))} />
        <Checkbox label="Forwarding & consolidation fee" checked={flags.packaging} onChange={(e) => setFlags((f) => ({ ...f, packaging: e.target.checked }))} />
        <Checkbox label="Repacking: remove seller boxes" checked={flags.repack} onChange={(e) => setFlags((f) => ({ ...f, repack: e.target.checked }))} />
        {isShipment && <Checkbox label="Repacking: gift preparation (from the configured price)" checked={flags.giftPreparation} onChange={(e) => setFlags((f) => ({ ...f, giftPreparation: e.target.checked }))} />}
        <Checkbox label="Shipping handling fee (max of % of shipping and minimum)" checked={flags.shippingHandling} onChange={(e) => setFlags((f) => ({ ...f, shippingHandling: e.target.checked }))} />
        <Checkbox label="International shipping is an estimate" checked={flags.estimatedIntl} onChange={(e) => setFlags((f) => ({ ...f, estimatedIntl: e.target.checked }))} />
      </div>
      <div className="mt-4 grid max-w-2xl gap-4 sm:grid-cols-2">
        {isShipment && <Input label="Items with extra protection for fragile items (fee per item)" type="number" min="0" max="50" step="1" value={fragileItems} onChange={(e) => setFragileItems(e.target.value)} />}
        {!isGift && <Input label="Pickups arranged (arrangement fee per pickup, if configured)" type="number" min="0" max="20" step="1" value={localPickups} onChange={(e) => setLocalPickups(e.target.value)} />}
        {!isGift && num('pickupCarrier', 'Pickup carrier charge (₹, the courier\'s actual charge)')}
      </div>
      {isShipment && (
        <div className="mt-4 grid gap-4 md:grid-cols-4">
          <Select label="Carrier" value={carrier.code} onChange={(e) => setCarrier((c) => ({ ...c, code: e.target.value, service: '' }))}>
            <option value="">— select —</option>
            {carriers.data?.filter((c) => c.enabled).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </Select>
          <Select label="Service level" value={carrier.service} onChange={(e) => setCarrier((c) => ({ ...c, service: e.target.value }))}>
            <option value="">—</option>
            {selectedCarrier?.serviceLevels.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </Select>
          <Input label="ETA min days" type="number" min={0} value={carrier.min} onChange={(e) => setCarrier((c) => ({ ...c, min: e.target.value }))} optional />
          <Input label="ETA max days" type="number" min={0} value={carrier.max} onChange={(e) => setCarrier((c) => ({ ...c, max: e.target.value }))} optional />
        </div>
      )}
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <p className="self-end pb-2 text-sm text-charcoal-700">Billed in INR. The customer also sees an approximate amount in their own currency.</p>
        <div className="md:col-span-2"><Textarea label="Notes to customer" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} optional /></div>
      </div>
      {preview && (
        <div className="mt-5 rounded-xl bg-mist-100 p-4 text-sm">
          <ul className="space-y-1">{preview.lines.map((l, i) => <li key={i} className="flex justify-between"><span>{l.label}</span><span>{inr(l.amount)}</span></li>)}</ul>
          <p className="mt-2 flex justify-between border-t border-charcoal-900/10 pt-2 font-bold"><span>Total (INR)</span><span>{inr(preview.totalInr)}</span></p>
          {/* GST is never typed in: the server adds it on top, line by line, from Admin → Configuration → GST. */}
          <p className="mt-2 text-xs text-charcoal-600" data-testid="gst-auto-note">GST is added on top automatically from the GST settings (rates, GST on switches and place of supply), by the customer’s billing state.</p>
          {preview.dutyEstimate && <DutyPreview duty={preview.dutyEstimate} />}
        </div>
      )}
      {error && <div className="mt-4"><Alert tone="error">{error}</Alert></div>}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button onClick={() => create(true)} loading={busy} disabled={!preview?.lines.length}>Create & send to customer</Button>
        <Button variant="secondary" onClick={() => create(false)} disabled={busy || !preview?.lines.length}>Save as draft</Button>
      </div>
    </Card>
  );
}
