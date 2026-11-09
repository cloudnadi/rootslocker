'use client';

import { ITEM_CONDITIONS, PHOTO_KINDS, type Locker, type LockerItem, type UserProfile, countryLabel } from '@rootslocker/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Input, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { uploadToPresignedUrl } from '@/lib/api';

function ReceiveForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [lockerId, setLockerId] = useState(params.get('locker') ?? '');
  const [lookup, setLookup] = useState<string | null>(params.get('locker'));
  const locker = useAdminApi<{ locker: Locker; customer?: UserProfile; items: LockerItem[] }>(lookup ? `/admin/lockers/${lookup}` : null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [photoFiles, setPhotoFiles] = useState<FileList | null>(null);
  const expected = locker.data?.items.filter((i) => i.status === 'EXPECTED') ?? [];

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (f.get(k) ? Number(f.get(k)) : undefined);
    const l = num('length'), w = num('width'), h = num('height');
    const files = Array.from(photoFiles ?? []);
    const reason = String(f.get('noPhotosReason') ?? '').trim();
    if (!files.length && reason.length < 5) {
      setError('Add at least one photo of the parcel. If no photo can be taken, give the reason below.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      // Photos go up first; the parcel is only recorded as received together with them.
      const photos: { photoId: string; kind: string; key: string }[] = [];
      for (const [n, file] of files.entries()) {
        const kind = n === 0 ? 'EXTERIOR' : String(f.get('photoKind') || 'OPENED');
        const up = await adminApi<{ photoId: string; key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`/admin/lockers/${lookup}/photos/upload-url`, { body: { kind, contentType: file.type, contentLength: file.size } });
        await uploadToPresignedUrl(up, file);
        photos.push({ photoId: up.photoId, kind, key: up.key });
      }
      const item = await adminApi<LockerItem>('/admin/locker-items', {
        body: {
          lockerId: lookup,
          expectedItemId: f.get('expectedItemId') || undefined,
          shoppingRequestId: f.get('shoppingRequestId') || undefined,
          productName: f.get('productName'),
          seller: f.get('seller') || undefined,
          orderReference: f.get('orderReference') || undefined,
          trackingNumber: f.get('trackingNumber') || undefined,
          weightGrams: num('weightGrams'),
          dimensions: l && w && h ? { lengthCm: l, widthCm: w, heightCm: h } : undefined,
          condition: f.get('condition'),
          storageLocation: f.get('storageLocation') || undefined,
          notes: f.get('notes') || undefined,
          photos,
          noPhotosReason: files.length ? undefined : reason,
        },
      });
      router.push(`/admin/lockers/item/?id=${item.id}&received=1`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t('admin.nav.receive')} intro="Scan or type the locker ID from the parcel label, then record weight, dimensions and condition, and add at least one photo." />
      <Card className="mb-6">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setLookup(lockerId.trim().toUpperCase()); }}>
          <div className="w-64"><Input label="Locker ID" value={lockerId} onChange={(e) => setLockerId(e.target.value)} placeholder="ROOTS-001234" required pattern="[Rr][Oo][Oo][Tt][Ss]-\d{6,}" /></div>
          <Button type="submit" variant="secondary">Find locker</Button>
        </form>
        {locker.error && <div className="mt-3"><Alert tone="error">{locker.error.message}</Alert></div>}
        {locker.data && <p className="mt-3 text-sm">✓ {locker.data.customer?.fullName} ({countryLabel(locker.data.customer?.country)}) · {locker.data.locker.status}</p>}
      </Card>
      {locker.loading && <Loading />}
      {locker.data && (
        <Card>
          <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
            <Select name="expectedItemId" label="Match expected package" optional>
              <option value="">— New / unmatched package —</option>
              {expected.map((i) => <option key={i.id} value={i.id}>{i.productName} · {i.seller} {i.orderReference}</option>)}
            </Select>
            <Input name="shoppingRequestId" label="Personal shopper request ID (not needed when matched above)" optional />
            <div className="md:col-span-2"><Input name="productName" label="Product description" required /></div>
            <Input name="seller" label="Seller" optional />
            <Input name="orderReference" label="Order reference" optional />
            <Input name="trackingNumber" label="Inbound tracking number" optional />
            <Input name="weightGrams" type="number" min={1} max={100000} label="Weight (grams)" required />
            <div className="grid grid-cols-3 gap-2 md:col-span-2">
              <Input name="length" type="number" min={1} step="0.1" label="Length (cm)" optional />
              <Input name="width" type="number" min={1} step="0.1" label="Width (cm)" optional />
              <Input name="height" type="number" min={1} step="0.1" label="Height (cm)" optional />
            </div>
            <Select name="condition" label="Condition" defaultValue="NOT_INSPECTED">
              {ITEM_CONDITIONS.map((c) => <option key={c} value={c}>{t(`status.condition.${c}`)}</option>)}
            </Select>
            <Input name="storageLocation" label="Storage location (shelf/bin)" optional />
            <div className="md:col-span-2 rounded-xl border border-charcoal-900/10 bg-mist-50 p-4" data-testid="receive-photos">
              <p className="text-sm font-semibold">Photos of the parcel (required)</p>
              <p className="mt-1 text-xs text-charcoal-600">We tell customers we photograph every parcel on arrival. The first photo is saved as the exterior; add more if you opened it.</p>
              <input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple className="mt-3 block text-sm" onChange={(e) => setPhotoFiles(e.target.files)} />
              {!photoFiles?.length && (
                <div className="mt-3">
                  <Input name="noPhotosReason" label="Only if no photo can be taken: why?" optional maxLength={300} />
                </div>
              )}
            </div>
            <div className="md:col-span-2"><Textarea name="notes" label="Internal notes (not visible to customer)" optional rows={2} /></div>
            {error && <div className="md:col-span-2"><Alert tone="error">{error}</Alert></div>}
            <div className="md:col-span-2"><Button type="submit" loading={busy}>Receive package</Button></div>
          </form>
        </Card>
      )}
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="lockers:write"><Suspense fallback={<Loading />}><ReceiveForm /></Suspense></RequirePermission>;
}
