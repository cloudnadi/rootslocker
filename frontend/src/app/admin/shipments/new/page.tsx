'use client';

import { countryLabel, type Address, type LockerItem, type Shipment, type UserProfile } from '@rootslocker/shared';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { CustomerPicker } from '@/components/admin/CustomerPicker';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, ErrorState, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { inr, weight } from '@/lib/format';

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

interface Customer360 { items: LockerItem[]; addresses: Address[] }
interface Estimate { totalWeightGrams: number; shippingOptions: { carrierName?: string; carrierCode: string; amountInr: number }[] }
interface Created { shipment?: Shipment; customerNotified?: boolean; requiresAcknowledgement?: boolean; warningKeys?: string[]; notShippable?: { id: string; productName: string }[] }

/** Step 2: the customer's own stored items and saved shipping addresses; the server applies every customer rule again. */
function ShipmentForm({ customer, onChangeCustomer }: { customer: UserProfile; onChangeCustomer: () => void }) {
  const router = useRouter();
  const { data, error: loadError, loading, reload } = useAdminApi<Customer360>(`/admin/customers/${customer.userId}`);
  const [picked, setPicked] = useState<string[]>([]);
  const [addressId, setAddressId] = useState<string>();
  const [notify, setNotify] = useState(false);
  const [warnings, setWarnings] = useState<Created>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [estimate, setEstimate] = useState<Estimate>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // One key per form: a double click or a retry after a lost connection can never create a second shipment.
  const submissionKey = useRef(newKey());
  const done = useRef(false);

  if (loading) return <Loading />;
  if (loadError || !data) return <ErrorState error={loadError} onRetry={reload} />;
  const stored = data.items.filter((i) => i.status === 'STORED');
  const addresses = data.addresses.filter((a) => a.type === 'SHIPPING');
  const chosenAddress = addresses.find((a) => a.id === (addressId ?? addresses.find((x) => x.isDefault)?.id ?? addresses[0]?.id));
  const toggle = (id: string) => { setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); setEstimate(undefined); setWarnings(undefined); setAcknowledged(false); };

  async function preview() {
    setError(undefined);
    try { setEstimate(await adminApi<Estimate>(`/admin/customers/${customer.userId}/shipping-estimate`, { body: { itemIds: picked, country: chosenAddress?.country } })); } catch (err) { setError(errorText(err)); }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || done.current || !chosenAddress || !picked.length) return;
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(undefined);
    try {
      const res = await adminApi<Created>('/admin/shipments/on-behalf', {
        body: {
          customerId: customer.userId,
          submissionKey: submissionKey.current,
          notifyCustomer: notify,
          itemIds: picked,
          addressId: chosenAddress.id,
          servicePreference: String(f.get('servicePreference') || 'EITHER'),
          insuranceInterest: f.get('insuranceInterest') === 'on',
          notes: f.get('notes') ? String(f.get('notes')) : undefined,
          acknowledgeWarnings: acknowledged || undefined,
        },
      });
      if (res.requiresAcknowledgement) { setWarnings(res); return; }
      done.current = true;
      router.push(`/admin/shipments/view/?id=${res.shipment!.id}`);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }

  return (
    <form className="space-y-6" onSubmit={submit}>
      <Card>
        <p className="text-sm"><span className="font-semibold">{customer.fullName}</span> · {customer.email} · {customer.lockerId ?? 'no locker'} · <button type="button" className="underline" onClick={onChangeCustomer}>Change customer</button></p>
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">2. Items to ship</h2>
        {!stored.length ? <p className="text-sm text-charcoal-600">This customer has no items stored in the locker. Items must be received and stored before they can be shipped.</p> : (
          <ul className="divide-y divide-charcoal-900/5 text-sm">
            {stored.map((i) => (
              <li key={i.id} className="py-2">
                <Checkbox checked={picked.includes(i.id)} onChange={() => toggle(i.id)} label={`${i.productName} · ${weight(i.weightGrams)}${i.shipCheck ? ` · ship check: ${i.shipCheck.status}` : ''}`} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">3. Delivery address</h2>
        {!addresses.length ? <Alert tone="warning">This customer has no saved shipping address. They need to add one in their account first.</Alert> : (
          <>
            <Select label="Shipping address" value={chosenAddress?.id} onChange={(e) => { setAddressId(e.target.value); setEstimate(undefined); }}>
              {addresses.map((a) => <option key={a.id} value={a.id}>{`${a.label ? `${a.label} · ` : ''}${a.name}, ${a.line1}, ${a.city}, ${countryLabel(a.country)}${a.isDefault ? ' (default)' : ''}`}</option>)}
            </Select>
            <p className="mt-2 text-xs text-charcoal-600">Only the customer&apos;s own saved addresses can be used.</p>
          </>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">4. Preferences</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select name="servicePreference" label="Speed to quote" defaultValue="EITHER">
            <option value="EITHER">Either</option>
            <option value="ECONOMY">Economy</option>
            <option value="EXPRESS">Express</option>
          </Select>
          <div className="self-end"><Checkbox name="insuranceInterest" label="Customer is interested in insurance" /></div>
          <div className="sm:col-span-2"><Textarea name="notes" label="Notes (e.g. what the customer told us)" optional maxLength={1000} /></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" disabled={!picked.length} onClick={() => void preview()}>Preview estimate</Button>
          {estimate && <span className="text-sm">{weight(estimate.totalWeightGrams)}{estimate.shippingOptions[0] ? ` · from ${inr(estimate.shippingOptions[0].amountInr)} (${estimate.shippingOptions[0].carrierName ?? estimate.shippingOptions[0].carrierCode})` : ' · no rate card for this country'}</span>}
        </div>
      </Card>
      {warnings && (
        <Alert tone="warning" title="Check before continuing">
          <ul className="list-disc pl-5">{(warnings.warningKeys ?? []).map((k) => <li key={k}>{t(k)}</li>)}</ul>
          {!!warnings.notShippable?.length && <p className="mt-2">Not shippable according to the checker: {warnings.notShippable.map((i) => i.productName).join(', ')}.</p>}
          <div className="mt-3"><Checkbox checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} label="I have checked these warnings and want to request the shipment anyway" /></div>
        </Alert>
      )}
      <Card>
        <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} label="Notify customer about this shipment (e-mail and in-app, with the reference number and a link)" />
        <p className="mt-2 text-xs text-charcoal-600">The customer still receives and pays the shipping quotation as usual.</p>
      </Card>
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={!picked.length || !chosenAddress || (!!warnings && !acknowledged)} className="px-8 py-3">Request shipment for {customer.fullName}</Button>
    </form>
  );
}

export default function NewShipmentForCustomerPage() {
  const [customer, setCustomer] = useState<UserProfile>();
  return (
    <RequirePermission permission="shipments:create_on_behalf">
      <PageHeader title="Request shipment for customer" intro="Request shipping for a customer who contacted us by WhatsApp, e-mail or phone, using their stored items and saved address. It then follows the normal shipping process." />
      {customer ? <ShipmentForm key={customer.userId} customer={customer} onChangeCustomer={() => setCustomer(undefined)} /> : <CustomerPicker onPick={setCustomer} />}
    </RequirePermission>
  );
}
