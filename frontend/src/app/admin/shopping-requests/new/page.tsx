'use client';

import { countryLabel, type PaginatedResult, type UserProfile } from '@rootslocker/shared';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { adminApi, errorText } from '@/components/admin/common';
import { flaggedFromError, NotShippableConfirm } from '@/components/ship-check/ItemShipCheck';
import { Alert, Button, Card, Checkbox, DefinitionList, Input, PageHeader, StatusBadge, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { ApiError, uploadToPresignedUrl } from '@/lib/api';
import { imageError, uploadErrorMessage } from '@/lib/guest-request';

interface ItemDraft { key: number; referenceImageKeys: string[]; uploading: boolean; uploadError?: string }

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Step 1: find the customer by name, e-mail, phone number or locker ID, and pick one. */
function CustomerPicker({ onPick }: { onPick: (c: UserProfile) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<UserProfile[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) { setError('Type at least 2 characters.'); return; }
    setBusy(true); setError(undefined);
    try {
      setResults((await adminApi<PaginatedResult<UserProfile>>(`/admin/customers?${new URLSearchParams({ q: q.trim() })}`)).items);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  return (
    <Card>
      <h2 className="mb-3 font-bold">1. Find the customer</h2>
      <form className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end" onSubmit={search} role="search">
        <div className="flex-1"><Input label="Search" placeholder="Name, email, phone or ROOTS-001234" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Button type="submit" loading={busy}>Search</Button>
      </form>
      {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
      {results && !results.length && (
        <p className="mt-4 text-sm text-charcoal-600" data-testid="no-customer">No customer found. Requests can only be created for existing accounts: ask the customer to register at the website first, then search again.</p>
      )}
      {!!results?.length && (
        <ul className="mt-4 divide-y divide-charcoal-900/10 rounded-lg border border-charcoal-900/10">
          {results.map((u) => (
            <li key={u.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{u.fullName} <StatusBadge entity="user" status={u.status} /></p>
                <p className="break-all text-charcoal-600">{u.email}{u.phone ? ` · ${u.phone}` : ''} · {u.lockerId ?? 'no locker'}</p>
              </div>
              <Button variant="secondary" disabled={u.status !== 'ACTIVE'} onClick={() => onPick(u)}>{u.status === 'ACTIVE' ? 'Select' : 'Account suspended'}</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Step 2: the same fields and rules as the customer's own form; the server applies the customer rules again. */
function RequestForm({ customer, onChangeCustomer }: { customer: UserProfile; onChangeCustomer: () => void }) {
  const router = useRouter();
  const [items, setItems] = useState<ItemDraft[]>([{ key: 1, referenceImageKeys: [], uploading: false }]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notify, setNotify] = useState(false);
  const [flagged, setFlagged] = useState<string[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  // One key per form: a double click or a retry after a lost connection can never create a second request.
  const submissionKey = useRef(newKey());
  const done = useRef(false);
  const base = `/admin/customers/${customer.userId}/uploads`;

  async function upload(idx: number, files: FileList | null) {
    if (!files?.length) return;
    setItems((s) => s.map((it, i) => (i === idx ? { ...it, uploading: true, uploadError: undefined } : it)));
    const keys: string[] = [];
    let uploadError: string | undefined;
    const already = items[idx]?.referenceImageKeys.length ?? 0;
    try {
      for (const file of Array.from(files)) {
        const bad = imageError(file, already + keys.length);
        if (bad) {
          uploadError = bad === 'count' ? t('site.request.imageCount') : t(`site.request.image${bad === 'type' ? 'Type' : bad === 'size' ? 'Size' : 'Empty'}`, { name: file.name });
          if (bad === 'count') break;
          continue;
        }
        const presigned = await adminApi<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`${base}/reference-image`, { body: { contentType: file.type, contentLength: file.size } });
        await uploadToPresignedUrl(presigned, file);
        await adminApi(`${base}/verify`, { body: { key: presigned.key } });
        keys.push(presigned.key);
      }
    } catch (err) { uploadError = uploadErrorMessage(err, t('site.request.uploadFailed')); }
    setItems((s) => s.map((it, i) => (i === idx ? { ...it, referenceImageKeys: [...it.referenceImageKeys, ...keys].slice(0, 5), uploading: false, uploadError } : it)));
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || done.current) return;
    const f = new FormData(e.currentTarget);
    const get = (k: string) => (f.get(k) ? String(f.get(k)) : undefined);
    setBusy(true); setError(undefined);
    try {
      const res = await adminApi<{ request: { id: string }; customerNotified: boolean }>('/admin/shopping-requests/on-behalf', {
        body: {
          customerId: customer.userId,
          submissionKey: submissionKey.current,
          notifyCustomer: notify,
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
            };
          }),
        },
      });
      done.current = true;
      router.push(`/admin/shopping-requests/view/?id=${res.request.id}&created=1${res.customerNotified ? '&notified=1' : ''}`);
    } catch (err) {
      const marked = flaggedFromError(err);
      if (marked) {
        setFlagged([...marked.keys()].map((i) => get(`item-${items[i]?.key}-productName`) ?? `Item ${i + 1}`));
        setAcknowledged(false);
      } else setError(err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ') : errorText(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="font-bold">Customer</h2>
          <Button type="button" variant="ghost" onClick={onChangeCustomer} disabled={busy}>Change customer</Button>
        </div>
        <div className="mt-3" data-testid="selected-customer">
          <DefinitionList rows={[
            ['Name', customer.fullName], ['Email', customer.email], ['Phone', customer.phone], ['Customer ID', <span key="id" className="break-all font-mono text-xs">{customer.userId}</span>],
            ['Locker', customer.lockerId], ['Country', countryLabel(customer.country)], ['Account status', <StatusBadge key="s" entity="user" status={customer.status} />],
          ]} />
        </div>
      </Card>
      {items.map((it, idx) => {
        const p = `item-${it.key}-`;
        return (
          <Card key={it.key}>
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-4 w-full text-lg font-bold">{t('shopping.item', { n: idx + 1 })}</legend>
              <div className="sm:col-span-2"><Input name={`${p}productName`} label={t('shopping.productName')} required maxLength={200} /></div>
              <div className="sm:col-span-2"><Input name={`${p}productUrl`} type="url" label={t('shopping.productUrl')} optional placeholder="https://" /></div>
              <Input name={`${p}preferredStore`} label={t('shopping.preferredStore')} optional />
              <Input name={`${p}brand`} label={t('shopping.brand')} optional />
              <Input name={`${p}quantity`} type="number" min={1} max={100} defaultValue={1} label={t('shopping.quantity')} required />
              <Input name={`${p}budget`} type="number" min={0} step="1" label={t('shopping.maxBudget')} optional />
              <Input name={`${p}size`} label={t('shopping.size')} optional />
              <Input name={`${p}color`} label={t('shopping.color')} optional />
              <div className="sm:col-span-2"><Input name={`${p}origin`} label={t('shopping.origin')} optional /></div>
              <div className="sm:col-span-2"><Textarea name={`${p}notes`} label="Description and notes" placeholder={t('shopping.notesPlaceholder')} optional rows={3} maxLength={1000} /></div>
              <div className="sm:col-span-2">
                <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple label={t('shopping.images')} hint={t('shopping.uploadHint')} optional onChange={(e) => void upload(idx, e.target.files)} />
                <p className="mt-1 text-xs text-charcoal-600" aria-live="polite">{it.uploading ? t('shopping.uploading') : it.referenceImageKeys.length ? `✓ ${it.referenceImageKeys.length}` : ''}</p>
                {it.uploadError && <p role="alert" className="mt-1 text-sm font-semibold text-earth-clay">{it.uploadError}</p>}
              </div>
              {items.length > 1 && (
                <div className="sm:col-span-2"><Button type="button" variant="ghost" onClick={() => setItems((s) => s.filter((x) => x.key !== it.key))}>{t('shopping.removeItem')}</Button></div>
              )}
            </fieldset>
          </Card>
        );
      })}
      <Button type="button" variant="secondary" disabled={items.length >= 20} onClick={() => setItems((s) => [...s, { key: Date.now(), referenceImageKeys: [], uploading: false }])}>+ {t('shopping.addItem')}</Button>
      <Card><Textarea name="customerNotes" label="Notes for the whole request (e.g. what the customer told us)" optional maxLength={2000} /></Card>
      <NotShippableConfirm items={flagged} destination={null} checked={acknowledged} onChange={setAcknowledged} />
      <Card>
        <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} label="Notify customer about this shopping request (e-mail and in-app, with the reference number and a link)" />
      </Card>
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={items.some((i) => i.uploading) || (flagged.length > 0 && !acknowledged)} className="px-8 py-3">Create request for {customer.fullName}</Button>
    </form>
  );
}

export default function NewRequestForCustomerPage() {
  const [customer, setCustomer] = useState<UserProfile>();
  return (
    <RequirePermission permission="shopping:create_on_behalf">
      <PageHeader title="Create request for customer" intro="Register a shopping request for a customer who contacted us by WhatsApp, e-mail, phone or social media. It then follows the normal shopping request process." />
      {customer ? <RequestForm key={customer.userId} customer={customer} onChangeCustomer={() => setCustomer(undefined)} /> : <CustomerPicker onPick={setCustomer} />}
    </RequirePermission>
  );
}
