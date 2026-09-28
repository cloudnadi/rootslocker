'use client';

import { OCCASIONS, PRODUCT_KINDS, PRODUCT_STATUSES, RESTRICTION_FLAGS, SHIPPING_ELIGIBILITY, type Category, type Product } from '@rootslocker/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, Input, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { uploadToPresignedUrl } from '@/lib/api';

function ProductEditor() {
  const id = useSearchParams().get('id');
  const router = useRouter();
  const product = useAdminApi<Product>(id ? `/admin/products/${id}` : null);
  const categories = useAdminApi<{ items: Category[] }>('/admin/categories');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (id && product.loading) return <Loading />;
  const p = product.data;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const list = (k: string) => String(f.get(k) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const body = {
      name: f.get('name'),
      description: f.get('description'),
      categorySlugs: (categories.data?.items ?? []).filter((c) => c.kind === 'CATEGORY' && f.get(`cat-${c.slug}`) === 'on').map((c) => c.slug),
      collectionSlugs: (categories.data?.items ?? []).filter((c) => c.kind === 'COLLECTION' && f.get(`cat-${c.slug}`) === 'on').map((c) => c.slug),
      brand: f.get('brand') || undefined,
      supplier: f.get('supplier') || undefined,
      origin: f.get('origin') || undefined,
      ingredients: f.get('ingredients') || undefined,
      weightGrams: f.get('weightGrams') ? Number(f.get('weightGrams')) : undefined,
      priceInr: Math.round(Number(f.get('price')) * 100),
      stock: Number(f.get('stock') ?? 0),
      status: f.get('status'),
      restrictionFlags: RESTRICTION_FLAGS.filter((r) => f.get(`flag-${r}`) === 'on'),
      shippingEligibility: f.get('shippingEligibility'),
      allowedCountries: list('allowedCountries').map((c) => c.toUpperCase()),
      kind: f.get('kind'),
      occasions: OCCASIONS.filter((o) => f.get(`occ-${o}`) === 'on'),
      // One item per line: "Kaju Katli | 100 g"
      hamperContents: String(f.get('hamperContents') ?? '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => { const [name, quantity = ''] = l.split('|').map((x) => x.trim()); return { name: name!, quantity }; }),
      localDelivery: f.get('localDelivery') === 'on',
      internationalDelivery: f.get('internationalDelivery') === 'on',
    };
    try {
      if (p) {
        await adminApi(`/admin/products/${p.id}`, { method: 'PATCH', body: { ...body, expectedVersion: p.version } });
        setMsg({ tone: 'success', text: 'Saved.' });
        void product.reload();
      } else {
        const created = await adminApi<Product>('/admin/products', { body: { ...body, slug: f.get('slug') } });
        router.replace(`/admin/products/edit/?id=${created.id}`);
      }
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  async function uploadImage(file?: File) {
    if (!file || !p) return;
    try {
      const up = await adminApi<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`/admin/products/${p.id}/images/upload-url`, { body: { contentType: file.type, contentLength: file.size } });
      await uploadToPresignedUrl(up, file);
      await adminApi(`/admin/products/${p.id}`, { method: 'PATCH', body: { expectedVersion: p.version, imageKeys: [...p.imageKeys, up.key] } });
      void product.reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  return (
    <>
      <PageHeader title={p ? p.name : 'New product'} intro="Never mark a product Allowed for international shipping until the destination rules have been verified." />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <Card>
        <form onSubmit={save} className="grid gap-4 md:grid-cols-3" key={p?.version ?? 'new'}>
          <div className="md:col-span-2"><Input name="name" label="Name" defaultValue={p?.name} required /></div>
          <Input name="slug" label="Slug" defaultValue={p?.slug} disabled={!!p} required={!p} pattern="[a-z0-9]+(-[a-z0-9]+)*" />
          <div className="md:col-span-3"><Textarea name="description" label="Description" defaultValue={p?.description} rows={4} /></div>
          <Input name="price" type="number" step="0.01" min={0} label="Price (₹)" defaultValue={p ? p.priceInr / 100 : undefined} required />
          <Input name="stock" type="number" min={0} label="Stock" defaultValue={p?.stock ?? 0} />
          <Select name="status" label={t('common.status')} defaultValue={p?.status ?? 'DRAFT'}>
            {PRODUCT_STATUSES.map((s) => <option key={s} value={s}>{t(`status.product.${s}`)}</option>)}
          </Select>
          <Input name="brand" label="Brand" defaultValue={p?.brand} optional />
          <Input name="supplier" label="Supplier (internal)" defaultValue={p?.supplier} optional />
          <Input name="origin" label="Origin" defaultValue={p?.origin} optional />
          <Input name="weightGrams" type="number" label="Weight (g)" defaultValue={p?.weightGrams} optional />
          <div className="md:col-span-2"><Input name="ingredients" label="Ingredients" defaultValue={p?.ingredients} optional /></div>
          <fieldset className="md:col-span-3">
            <legend className="mb-2 text-sm font-semibold">Categories & collections</legend>
            <div className="grid gap-2 sm:grid-cols-4">
              {categories.data?.items.map((c) => <Checkbox key={c.slug} name={`cat-${c.slug}`} label={`${c.name}${c.kind === 'COLLECTION' ? ' ★' : ''}`} defaultChecked={p?.categorySlugs.includes(c.slug) || p?.collectionSlugs.includes(c.slug)} />)}
            </div>
          </fieldset>
          <fieldset className="md:col-span-3">
            <legend className="mb-2 text-sm font-semibold">Restrictions</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {RESTRICTION_FLAGS.map((r) => <Checkbox key={r} name={`flag-${r}`} label={t(`restriction.flags.${r}`)} defaultChecked={p?.restrictionFlags.includes(r)} />)}
            </div>
          </fieldset>
          <Select name="shippingEligibility" label="Shipping eligibility" defaultValue={p?.shippingEligibility ?? 'UNVERIFIED'}>
            {SHIPPING_ELIGIBILITY.map((s) => <option key={s} value={s}>{t(`status.eligibility.${s}`)}</option>)}
          </Select>
          <div className="md:col-span-2"><Input name="allowedCountries" label="Verified destination countries (comma-separated ISO codes)" defaultValue={p?.allowedCountries.join(', ')} optional /></div>
          <fieldset className="rounded-2xl bg-ivory-100 p-4 md:col-span-3">
            <legend className="px-1 text-sm font-semibold">Gift hamper</legend>
            <div className="grid gap-4 md:grid-cols-3">
              <Select name="kind" label="Type" defaultValue={p?.kind ?? 'PRODUCT'}>
                {PRODUCT_KINDS.map((k) => <option key={k} value={k}>{k === 'HAMPER' ? 'Gift hamper' : 'Product'}</option>)}
              </Select>
              <Checkbox name="localDelivery" label="Deliverable within India" defaultChecked={p?.localDelivery ?? true} />
              <Checkbox name="internationalDelivery" label="Can be shipped abroad (quoted)" defaultChecked={p?.internationalDelivery ?? true} />
              <div className="md:col-span-3">
                <Textarea name="hamperContents" label={"What's inside — one item per line, e.g. \"Kaju Katli | 100 g\""} rows={6} optional
                  defaultValue={(p?.hamperContents ?? []).map((c) => (c.quantity ? `${c.name} | ${c.quantity}` : c.name)).join('\n')} />
              </div>
              <div className="md:col-span-3">
                <p className="mb-2 text-sm font-semibold">Occasions</p>
                <div className="grid gap-2 sm:grid-cols-4">
                  {OCCASIONS.map((o) => <Checkbox key={o} name={`occ-${o}`} label={t(`gifts.occasions.${o}`)} defaultChecked={p?.occasions?.includes(o)} />)}
                </div>
              </div>
            </div>
          </fieldset>
          <div className="md:col-span-3"><Button type="submit">{t('common.save')}</Button></div>
        </form>
      </Card>
      {p && (
        <Card className="mt-6">
          <h2 className="mb-3 font-bold">Images ({p.imageKeys.length})</h2>
          <Input type="file" label="Upload image" accept="image/jpeg,image/png,image/webp" onChange={(e) => uploadImage(e.target.files?.[0])} />
        </Card>
      )}
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="catalog:write"><Suspense fallback={<Loading />}><ProductEditor /></Suspense></RequirePermission>;
}
