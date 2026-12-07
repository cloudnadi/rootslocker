'use client';

import { isNotShippable } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { LockerAddressNote } from '@/components/account/LockerAddressNote';
import { ItemShipCheckField, NotShippableConfirm, flaggedFromError, useShipCheckDestination, type ChosenShipCheck } from '@/components/ship-check/ItemShipCheck';
import { Alert, Button, Card, Input, PageHeader, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, uploadToPresignedUrl } from '@/lib/api';
import { imageError, uploadErrorMessage } from '@/lib/guest-request';
import { usePublicConfig } from '@/lib/public-config';

interface ItemDraft { key: number; referenceImageKeys: string[]; uploading: boolean; uploadError?: string; check?: ChosenShipCheck }

export default function NewShoppingRequestPage() {
  const router = useRouter();
  const { config } = usePublicConfig();
  const [items, setItems] = useState<ItemDraft[]>([{ key: 1, referenceImageKeys: [], uploading: false }]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const destination = useShipCheckDestination();
  const setCheck = (key: number, check?: ChosenShipCheck) => setItems((s) => s.map((it) => (it.key === key ? { ...it, check } : it)));
  const field = (name: string) => String((formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? '');
  const prohibited = items.flatMap((it, idx) => (isNotShippable(it.check?.status) ? [field(`item-${it.key}-productName`) || t('shopping.item', { n: idx + 1 })] : []));

  async function upload(idx: number, files: FileList | null) {
    if (!files?.length) return;
    setItems((s) => s.map((it, i) => (i === idx ? { ...it, uploading: true, uploadError: undefined } : it)));
    const keys: string[] = [];
    let uploadError: string | undefined;
    const already = items[idx]?.referenceImageKeys.length ?? 0;
    try {
      for (const file of Array.from(files)) {
        // Checked here first, with a message that names the file and the problem (BUG-017): an unsupported type
        // (an SVG chosen with "All files"), an empty or too-large file, or a sixth image never reach the server.
        const bad = imageError(file, already + keys.length);
        if (bad) {
          uploadError = bad === 'count' ? t('site.request.imageCount') : t(`site.request.image${bad === 'type' ? 'Type' : bad === 'size' ? 'Size' : 'Empty'}`, { name: file.name });
          if (bad === 'count') break;
          continue;
        }
        const presigned = await api<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>('/me/uploads/reference-image', { body: { contentType: file.type, contentLength: file.size } });
        await uploadToPresignedUrl(presigned, file);
        // The server checks what the file really is (not what its name says); a rejected file is deleted and explained here.
        await api('/me/uploads/verify', { body: { key: presigned.key } });
        keys.push(presigned.key);
      }
    } catch (err) {
      uploadError = uploadErrorMessage(err, t('site.request.uploadFailed'));
    }
    // Files accepted before a rejected one stay attached.
    setItems((s) => s.map((it, i) => (i === idx ? { ...it, referenceImageKeys: [...it.referenceImageKeys, ...keys].slice(0, 5), uploading: false, uploadError } : it)));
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
          acknowledgeShipCheck: acknowledged || undefined,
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
              shipCheck: it.check ? { hsCode: it.check.hsCode, category: it.check.category, confidence: it.check.confidence } : undefined,
            };
          }),
        },
      });
      router.push(`/account/shopping-requests/view/?id=${res.id}&created=1`);
    } catch (err) {
      // Items the server's automatic check says are not allowed: show them and ask to confirm.
      const flagged = flaggedFromError(err);
      if (flagged) {
        setItems((s) => s.map((it, idx) => (flagged.has(idx) ? { ...it, check: flagged.get(idx) } : it)));
        setAcknowledged(false);
      } else setError(err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ') : t('common.errorGeneric'));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t('shopping.formTitle')} intro={t('shopping.formIntro')} />
      <p className="mb-2 text-sm text-muted" data-testid="price-note">{t('shopping.formPriceNote', { pct: config.personalShopperPriceTolerancePct ?? 5 })} <Link href="/legal/personal-shopping-terms/" className="font-semibold text-navy-800 underline underline-offset-2">{t('shopping.termsLink')}</Link></p>
      <p className="mb-4 text-sm text-muted">{t('help.prohibitedHint')} <Link href="/prohibited-items/" className="font-semibold text-navy-800 underline underline-offset-2">{t('help.prohibitedLink')}</Link></p>
      <div className="mb-4"><LockerAddressNote /></div>
      <form ref={formRef} onSubmit={submit} className="space-y-6">
        {items.map((it, idx) => {
          const p = `item-${it.key}-`;
          return (
            <Card key={it.key}>
              <fieldset className="grid gap-4 sm:grid-cols-2">
                <legend className="mb-4 flex w-full items-center justify-between text-lg font-bold">
                  {t('shopping.item', { n: idx + 1 })}
                </legend>
                <div className="sm:col-span-2"><Input name={`${p}productName`} label={t('shopping.productName')} required maxLength={200} onChange={() => it.check && setCheck(it.key, undefined)} /></div>
                <div className="sm:col-span-2"><Input name={`${p}productUrl`} type="url" label={t('shopping.productUrl')} optional placeholder="https://" /></div>
                <div className="sm:col-span-2">
                  <ItemShipCheckField
                    context="shopping"
                    destination={destination}
                    getProductText={() => [field(`${p}brand`), field(`${p}productName`)].filter(Boolean).join(' ')}
                    getQuantity={() => Number(field(`${p}quantity`)) || undefined}
                    value={it.check}
                    onChange={(v) => setCheck(it.key, v)}
                  />
                </div>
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
                  {it.uploadError && <p role="alert" className="mt-1 text-sm font-semibold text-earth-clay" data-testid="upload-error">{it.uploadError}</p>}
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
        <NotShippableConfirm items={prohibited} destination={destination} checked={acknowledged} onChange={setAcknowledged} />
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="submit" loading={busy} disabled={items.some((i) => i.uploading) || (prohibited.length > 0 && !acknowledged)} className="px-8 py-3">{t('shopping.submit')}</Button>
      </form>
    </>
  );
}
