'use client';

import { ITEM_CONDITIONS, LOCKER_ITEM_STATUSES, LOCKER_ITEM_TRANSITIONS, PHOTO_KINDS, RESTRICTION_FLAGS, SHIPPING_ELIGIBILITY, type AuditLogEntry, type LockerItem } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { DeleteRecordPanel } from '@/components/admin/DeleteRecordPanel';
import { AdminShipCheck } from '@/components/admin/AdminShipCheck';
import { AdminLink, JsonDiff, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, DataTable, DefinitionList, ErrorState, Input, Loading, PageHeader, Select, StatusBadge, Td, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { uploadToPresignedUrl } from '@/lib/api';
import { date, dims, weight } from '@/lib/format';
import { RawImage } from '@/components/ui/RawImage';

type Item = LockerItem & { photoUrls: { id: string; kind: string; url: string }[]; audit: AuditLogEntry[] };

function ItemAdmin() {
  const params = useSearchParams();
  const id = params.get('id');
  const { can } = useAdmin();
  const { data: item, error, loading, reload } = useAdminApi<Item>(id ? `/admin/locker-items/${id}` : null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [kind, setKind] = useState<string>('EXTERIOR');
  const [uploading, setUploading] = useState(false);
  if (loading) return <Loading />;
  if (error || !item) return <ErrorState error={error} onRetry={reload} />;
  const editable = can('lockers:write');
  const nextStatuses = [item.status, ...LOCKER_ITEM_TRANSITIONS[item.status]];

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (f.get(k) ? Number(f.get(k)) : undefined);
    const l = num('length'), w = num('width'), h = num('height');
    try {
      await adminApi(`/admin/locker-items/${item!.id}`, {
        method: 'PATCH',
        body: {
          expectedVersion: item!.version,
          status: f.get('status'),
          productName: f.get('productName'),
          weightGrams: num('weightGrams'),
          dimensions: l && w && h ? { lengthCm: l, widthCm: w, heightCm: h } : undefined,
          condition: f.get('condition'),
          storageLocation: f.get('storageLocation') || undefined,
          restrictionFlags: RESTRICTION_FLAGS.filter((r) => f.get(`flag-${r}`) === 'on'),
          shippingEligibility: f.get('shippingEligibility'),
          customerActionRequired: String(f.get('customerActionRequired') ?? ''),
          moveToLockerId: f.get('moveToLockerId') || undefined,
          notes: f.get('notes') || undefined,
          pickupRef: f.get('pickupRef') || undefined,
          pickupCarrierInr: f.get('pickupCarrier') ? Math.round(Number(f.get('pickupCarrier')) * 100) : undefined,
        },
      });
      setMsg({ tone: 'success', text: 'Saved.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  async function uploadPhoto(file?: File) {
    if (!file) return;
    setUploading(true);
    try {
      const up = await adminApi<{ photoId: string; key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`/admin/locker-items/${item!.id}/photos/upload-url`, { body: { kind, contentType: file.type, contentLength: file.size } });
      await uploadToPresignedUrl(up, file);
      await adminApi(`/admin/locker-items/${item!.id}/photos`, { body: { photoId: up.photoId, kind, key: up.key } });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <PageHeader title={item.productName} intro={`${item.id} · ${item.source}`} actions={<StatusBadge entity="lockerItem" status={item.status} />} />
      {params.get('received') && <div className="mb-4"><Alert tone="success">Package received. The customer has been notified. Add more photos below if needed.</Alert></div>}
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <DefinitionList rows={[
            ['Locker', <AdminLink key="l" href={`/admin/lockers/view/?id=${item.lockerId}`}>{item.lockerId}</AdminLink>],
            ['Customer', <AdminLink key="c" href={`/admin/customers/view/?id=${item.userId}`}>{item.userId.slice(0, 14)}…</AdminLink>],
            ['Seller', item.seller], ['Pickup ref', item.pickupRef], ['Pickup carrier charge', item.pickupCarrierInr !== undefined ? `₹${(item.pickupCarrierInr / 100).toLocaleString('en-IN')}` : undefined], ['Order ref', item.orderReference], ['Tracking', item.trackingNumber],
            ['Received', date(item.receivedAt, true)], ['Weight', weight(item.weightGrams)], ['Dimensions', dims(item.dimensions)],
            ['Storage deadline', date(item.storageDeadline)], ['Shipment', item.shipmentId ? <AdminLink key="s" href={`/admin/shipments/view/?id=${item.shipmentId}`}>View</AdminLink> : '—'],
          ]} />
          <AdminShipCheck check={item.shipCheck} base={`/admin/locker-items/${item.id}/ship-check`} canEdit={editable} onDone={() => void reload()} />
        </Card>
        <Card>
          <h2 className="mb-3 font-bold">Photographs</h2>
          <ul className="mb-4 grid grid-cols-3 gap-2">
            {item.photoUrls.map((p) => (
              <li key={p.id}>
                <a href={p.url} target="_blank" rel="noopener noreferrer"><RawImage src={p.url} alt={p.kind} className="aspect-square w-full rounded-lg object-cover" /></a>
                <p className="text-xs">{p.kind}</p>
              </li>
            ))}
          </ul>
          {editable && (
            <div className="flex flex-wrap items-end gap-2">
              <Select label="Photo type" value={kind} onChange={(e) => setKind(e.target.value)}>
                {PHOTO_KINDS.map((k) => <option key={k}>{k}</option>)}
              </Select>
              <Input type="file" label="Upload" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => uploadPhoto(e.target.files?.[0])} disabled={uploading} />
            </div>
          )}
        </Card>
      </div>
      {editable && (
        <Card className="mt-6">
          <h2 className="mb-4 font-bold">Update item</h2>
          <form onSubmit={save} className="grid gap-4 md:grid-cols-3" key={item.version}>
            <Select name="status" label={t('common.status')} defaultValue={item.status}>
              {LOCKER_ITEM_STATUSES.filter((s) => nextStatuses.includes(s)).map((s) => <option key={s} value={s}>{t(`status.lockerItem.${s}`)}</option>)}
            </Select>
            <Select name="condition" label="Condition" defaultValue={item.condition ?? 'NOT_INSPECTED'}>
              {ITEM_CONDITIONS.map((c) => <option key={c} value={c}>{t(`status.condition.${c}`)}</option>)}
            </Select>
            <Select name="shippingEligibility" label="Shipping eligibility" defaultValue={item.shippingEligibility}>
              {SHIPPING_ELIGIBILITY.map((c) => <option key={c} value={c}>{t(`status.eligibility.${c}`)}</option>)}
            </Select>
            <div className="md:col-span-3"><Input name="productName" label="Product" defaultValue={item.productName} required /></div>
            <Input name="weightGrams" type="number" label="Weight (g)" defaultValue={item.weightGrams} optional />
            <Input name="storageLocation" label="Storage location" defaultValue={item.storageLocation} optional />
            <Input name="pickupRef" label="Pickup reference" defaultValue={item.pickupRef} optional />
            <Input name="pickupCarrier" type="number" min="0" step="0.01" label="Pickup carrier charge (₹)" defaultValue={item.pickupCarrierInr !== undefined ? item.pickupCarrierInr / 100 : undefined} optional />
            <Input name="moveToLockerId" label="Move to locker" placeholder="ROOTS-00xxxx" optional />
            <Input name="length" type="number" step="0.1" label="Length (cm)" defaultValue={item.dimensions?.lengthCm} optional />
            <Input name="width" type="number" step="0.1" label="Width (cm)" defaultValue={item.dimensions?.widthCm} optional />
            <Input name="height" type="number" step="0.1" label="Height (cm)" defaultValue={item.dimensions?.heightCm} optional />
            <fieldset className="md:col-span-3">
              <legend className="mb-2 text-sm font-semibold">Restrictions</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {RESTRICTION_FLAGS.map((r) => <Checkbox key={r} name={`flag-${r}`} label={t(`restriction.flags.${r}`)} defaultChecked={item.restrictionFlags.includes(r)} />)}
              </div>
            </fieldset>
            <div className="md:col-span-3"><Textarea name="customerActionRequired" label="Request customer clarification (visible to customer, clears when empty)" defaultValue={item.customerActionRequired} optional rows={2} /></div>
            <div className="md:col-span-3"><Textarea name="notes" label="Internal notes" defaultValue={item.notes} optional rows={2} /></div>
            <div className="md:col-span-3"><Button type="submit">{t('common.save')}</Button></div>
          </form>
        </Card>
      )}
      {can('records:delete') && <div className="mt-6"><DeleteRecordPanel kind="item" id={item.id} productName={item.productName} lockerId={item.lockerId} /></div>}
      <h2 className="mb-3 mt-8 font-bold">Audit trail</h2>
      <DataTable head={['When', 'Actor', 'Action', 'Before', 'After']}>
        {item.audit.map((a) => <tr key={a.id}><Td>{date(a.timestamp, true)}</Td><Td>{a.actorEmail ?? a.actorType}</Td><Td>{a.action}</Td><Td><JsonDiff value={a.previousValue} /></Td><Td><JsonDiff value={a.newValue} /></Td></tr>)}
      </DataTable>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="lockers:read"><Suspense fallback={<Loading />}><ItemAdmin /></Suspense></RequirePermission>;
}
