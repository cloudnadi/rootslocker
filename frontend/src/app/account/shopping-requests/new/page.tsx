'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, Input, PageHeader, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, uploadToPresignedUrl } from '@/lib/api';

interface ItemDraft { key: number; referenceImageKeys: string[]; uploading: boolean }

export default function NewShoppingRequestPage() {
  const router = useRouter();
  const [items, setItems] = useState<ItemDraft[]>([{ key: 1, referenceImageKeys: [], uploading: false }]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function upload(idx: number, files: FileList | null) {
    if (!files?.length) return;
    setItems((s) => s.map((it, i) => (i === idx ? { ...it, uploading: true } : it)));
    try {
      const keys: string[] = [];
      for (const file of Array.from(files).slice(0, 5)) {
        const presigned = await api<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>('/me/uploads/reference-image', { body: { contentType: file.type, contentLength: file.size } });
        await uploadToPresignedUrl(presigned, file);
        keys.push(presigned.key);
      }
      setItems((s) => s.map((it, i) => (i === idx ? { ...it, referenceImageKeys: [...it.referenceImageKeys, ...keys].slice(0, 5), uploading: false } : it)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
      setItems((s) => s.map((it, i) => (i === idx ? { ...it, uploading: false } : it)));
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => (f.get(k) ? String(f.get(k)) : undefined);
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ id: string; requestNumber: string }>('/me/shopping-requests', {
        body: {
          customerNotes: get('customerNotes'),
          items: items.map((it) => {
            const p = `item-${it.key}-`;
            const budget = Number(get(`${p}budget`) ?? 0);
            return {
              productName: get(`${p}productName`),
              productUrl: get(`${p}productUrl`),
              preferredStore: get(`${p}preferredStore`),
              quantity: Number(get(`${p}quantity`) ?? 1),
              size: get(`${p}size`),
              color: get(`${p}color`),
              brand: get(`${p}brand`),
              maxBudget: budget > 0 ? { amount: Math.round(budget * 100), currency: 'INR' } : undefined,
              originRequirement: get(`${p}origin`),
              notes: get(`${p}notes`),
              referenceImageKeys: it.referenceImageKeys,
            };
          }),
        },
      });
      router.push(`/account/shopping-requests/view/?id=${res.id}&created=1`);
    } catch (err) {
      setError(err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ') : t('common.errorGeneric'));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t('shopping.formTitle')} intro={t('shopping.formIntro')} />
      <form onSubmit={submit} className="space-y-6">
        {items.map((it, idx) => {
          const p = `item-${it.key}-`;
          return (
            <Card key={it.key}>
              <fieldset className="grid gap-4 sm:grid-cols-2">
                <legend className="mb-4 flex w-full items-center justify-between text-lg font-bold">
                  {t('shopping.item', { n: idx + 1 })}
                </legend>
                <div className="sm:col-span-2"><Input name={`${p}productName`} label={t('shopping.productName')} required maxLength={200} /></div>
                <div className="sm:col-span-2"><Input name={`${p}productUrl`} type="url" label={t('shopping.productUrl')} optional placeholder="https://" /></div>
                <Input name={`${p}preferredStore`} label={t('shopping.preferredStore')} optional />
                <Input name={`${p}brand`} label={t('shopping.brand')} optional />
                <Input name={`${p}quantity`} type="number" min={1} max={100} defaultValue={1} label={t('shopping.quantity')} required />
                <Input name={`${p}budget`} type="number" min={0} step="1" label={t('shopping.maxBudget')} optional />
                <Input name={`${p}size`} label={t('shopping.size')} optional />
                <Input name={`${p}color`} label={t('shopping.color')} optional />
                <div className="sm:col-span-2"><Input name={`${p}origin`} label={t('shopping.origin')} optional /></div>
                <div className="sm:col-span-2"><Textarea name={`${p}notes`} label={t('shopping.notes')} placeholder={t('shopping.notesPlaceholder')} optional rows={3} /></div>
                <div className="sm:col-span-2">
                  <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple label={t('shopping.images')} hint={t('shopping.uploadHint')} optional onChange={(e) => upload(idx, e.target.files)} />
                  <p className="mt-1 text-xs text-charcoal-600" aria-live="polite">{it.uploading ? t('shopping.uploading') : it.referenceImageKeys.length ? `✓ ${it.referenceImageKeys.length}` : ''}</p>
                </div>
                {items.length > 1 && (
                  <div className="sm:col-span-2">
                    <Button type="button" variant="ghost" onClick={() => setItems((s) => s.filter((x) => x.key !== it.key))}>{t('shopping.removeItem')}</Button>
                  </div>
                )}
              </fieldset>
            </Card>
          );
        })}
        <Button type="button" variant="secondary" disabled={items.length >= 20} onClick={() => setItems((s) => [...s, { key: Date.now(), referenceImageKeys: [], uploading: false }])}>
          + {t('shopping.addItem')}
        </Button>
        <Card>
          <Textarea name="customerNotes" label={t('shopping.generalNotes')} optional maxLength={2000} />
        </Card>
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="submit" loading={busy} disabled={items.some((i) => i.uploading)} className="px-8 py-3">{t('shopping.submit')}</Button>
      </form>
    </>
  );
}
