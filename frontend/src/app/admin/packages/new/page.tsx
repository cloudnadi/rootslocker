'use client';

import { MAX_PACKAGES_PER_SUBMISSION, type LockerItem, type UserProfile } from '@rootslocker/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { CustomerPicker } from '@/components/admin/CustomerPicker';
import { adminApi, errorText } from '@/components/admin/common';
import { ApiError } from '@/lib/api';
import { Alert, Button, Card, Checkbox, Input, PageHeader } from '@/components/ui';

interface Row { key: number; seller: string; productDescription: string; orderNumber: string; trackingNumber: string; packageCount: string }
interface Created { items: LockerItem[] }

let rowKey = 0;
const blank = (): Row => ({ key: ++rowKey, seller: '', productDescription: '', orderNumber: '', trackingNumber: '', packageCount: '1' });

function PackageForm({ customer, onChangeCustomer }: { customer: UserProfile; onChangeCustomer: () => void }) {
  const router = useRouter();
  const [pickupRef, setPickupRef] = useState('');
  const [pickupCarrier, setPickupCarrier] = useState('');
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [notify, setNotify] = useState(true);
  const [flagged, setFlagged] = useState<string[]>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const patch = (key: number, p: Partial<Row>) => { setRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x))); setFlagged(undefined); setAcknowledged(false); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const res = await adminApi<Created>(`/admin/customers/${customer.userId}/packages`, {
        body: {
          pickupRef: pickupRef.trim(),
          pickupCarrierInr: pickupCarrier ? Math.round(Number(pickupCarrier) * 100) : undefined,
          notifyCustomer: notify,
          acknowledgeShipCheck: acknowledged || undefined,
          packages: rows.map((r) => ({
            seller: r.seller.trim(),
            productDescription: r.productDescription.trim(),
            orderNumber: r.orderNumber.trim() || undefined,
            trackingNumber: r.trackingNumber.trim() || undefined,
            packageCount: Number(r.packageCount) || 1,
          })),
        },
      });
      router.push(res.items.length === 1 ? `/admin/lockers/item/?id=${res.items[0]!.id}` : '/admin/lockers/');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SHIP_CHECK_CONFIRM') setFlagged((err.details ?? []).map((d) => d.message));
      else setError(errorText(err));
    } finally { setBusy(false); }
  }

  return (
    <form className="space-y-6" onSubmit={submit}>
      <Card>
        <p className="text-sm"><span className="font-semibold">{customer.fullName}</span> · {customer.email} · {customer.lockerId ?? 'no locker'} · <button type="button" className="underline" onClick={onChangeCustomer}>Change customer</button></p>
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">2. Pickup</h2>
        <Input label="Pickup reference" hint="Free text: the courier booking number, AWB or ticket for the pickup we arranged." value={pickupRef} onChange={(e) => setPickupRef(e.target.value)} maxLength={100} required />
        <Input label="Pickup carrier charge (₹)" hint="The courier's charge for this pickup, if you know it. It is filled in for you on the shipping quotation, with the pickup arrangement fee." type="number" min="0" step="0.01" value={pickupCarrier} onChange={(e) => setPickupCarrier(e.target.value)} optional />
      </Card>
      {rows.map((r, i) => (
        <Card key={r.key}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-bold">Package {i + 1}</h2>
            {rows.length > 1 && <Button type="button" variant="secondary" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>Remove</Button>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Seller / pickup from" value={r.seller} onChange={(e) => patch(r.key, { seller: e.target.value })} maxLength={120} required />
            <Input label="What is in it" value={r.productDescription} onChange={(e) => patch(r.key, { productDescription: e.target.value })} maxLength={300} required />
            <Input label="Order number" value={r.orderNumber} onChange={(e) => patch(r.key, { orderNumber: e.target.value })} maxLength={100} optional />
            <Input label="Tracking number" value={r.trackingNumber} onChange={(e) => patch(r.key, { trackingNumber: e.target.value })} maxLength={100} optional />
            <Input label="Number of parcels" type="number" min={1} max={20} value={r.packageCount} onChange={(e) => patch(r.key, { packageCount: e.target.value })} />
          </div>
        </Card>
      ))}
      {rows.length < MAX_PACKAGES_PER_SUBMISSION && <Button type="button" variant="secondary" onClick={() => setRows((x) => [...x, blank()])}>Add another package</Button>}
      {flagged && (
        <Alert tone="warning" title="Check before continuing">
          <p>The ship checker says these may not be shippable: {flagged.join(', ')}.</p>
          <div className="mt-3"><Checkbox checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} label="I have checked this and want to register anyway" /></div>
        </Alert>
      )}
      <Card>
        <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} label="Notify the customer (e-mail and in-app: we are expecting this package)" />
      </Card>
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={!pickupRef.trim() || (!!flagged && !acknowledged)} className="px-8 py-3">Register for {customer.fullName}</Button>
    </form>
  );
}

export default function NewExpectedPackageForCustomerPage() {
  const [customer, setCustomer] = useState<UserProfile>();
  return (
    <RequirePermission permission="packages:create_on_behalf">
      <PageHeader title="Register expected package for customer" intro="Register a package we are picking up (or that is on its way) in the customer's locker as expected, with the pickup reference. When it arrives, receive it against this entry and the status updates for you and the customer." />
      {customer ? <PackageForm key={customer.userId} customer={customer} onChangeCustomer={() => setCustomer(undefined)} /> : <CustomerPicker onPick={setCustomer} />}
    </RequirePermission>
  );
}
