'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isNotShippable, type ShoppingListItem } from '@rootslocker/shared';
import { CategoryPanel, ICON, LineIcon, NoticeBanner, ResultPanel, StatusBadge, countryName, type PublicNotice } from '@/components/ship-check/ShipCheckResult';
import { Alert, Button, Card, Checkbox, ErrorState, Input, Loading, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';

interface ListResponse {
  destination: string | null;
  suggestedDestination: string | null;
  countries: { code: string; name: string }[];
  categories: { id: string; name: string }[];
  notices: PublicNotice[];
  whatsappNumber: string;
  items: ShoppingListItem[];
  summary: { total: number; allowed: number; limited: number; review: number; notAllowed: number; checking: number };
}

const k = 'site.shipCheck.list';
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t('common.errorGeneric'));

function DestinationPicker({ data, onSaved, compact }: { data: ListResponse; onSaved: () => void; compact?: boolean }) {
  const [country, setCountry] = useState(data.destination ?? data.suggestedDestination ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!country) return;
    setBusy(true);
    try {
      await api('/me/ship-check/destination', { method: 'PUT', body: { country } });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3" data-testid="destination-picker">
      <div className="min-w-0 flex-1">
        <Select label={compact ? t('site.shipCheck.destination') : t(`${k}.destinationTitle`)} value={country} onChange={(e) => setCountry(e.target.value)} required>
          <option value="">{t('site.shipCheck.chooseCountry')}</option>
          {data.countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </Select>
      </div>
      <Button type="submit" loading={busy} disabled={!country}>{t(`${k}.saveDestination`)}</Button>
      {error && <div className="w-full"><Alert tone="error">{error}</Alert></div>}
    </form>
  );
}

function AddItem({ onAdded }: { onAdded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get('productName') ?? '').trim();
    if (!name) return;
    setBusy(true);
    setError(undefined);
    try {
      const url = /^https?:\/\//i.test(name) ? name : undefined;
      await api('/me/shopping-list/items', { body: { productName: name, productUrl: url, quantity: Number(f.get('quantity')) || 1, notes: String(f.get('notes') ?? '').trim() || undefined } });
      form.reset();
      onAdded();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <h2 className="mb-3 font-bold">{t(`${k}.addTitle`)}</h2>
      <form onSubmit={add} className="grid grid-cols-[1fr_5.5rem] gap-3">
        <div className="col-span-2 sm:col-span-1"><Input name="productName" label={t(`${k}.productName`)} placeholder={t('site.shipCheck.productPlaceholder')} required maxLength={200} /></div>
        <div className="col-span-1"><Input name="quantity" type="number" min={1} max={1000} defaultValue={1} inputMode="numeric" label={t(`${k}.quantity`)} /></div>
        <details className="col-span-2 text-sm">
          <summary className="cursor-pointer font-semibold text-navy-800">{t(`${k}.notes`)}</summary>
          <div className="mt-2"><Textarea name="notes" label={t(`${k}.notes`)} rows={2} maxLength={500} optional /></div>
        </details>
        {error && <div className="col-span-2"><Alert tone="error">{error}</Alert></div>}
        <div className="col-span-2"><Button type="submit" loading={busy} className="w-full sm:w-auto">{t(`${k}.add`)}</Button></div>
      </form>
    </Card>
  );
}

function ItemRow({ item, data, selected, onSelect, onChanged }: { item: ShoppingListItem; data: ListResponse; selected: boolean; onSelect: (v: boolean) => void; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const status = item.check?.result.status;
  const pending = item.checkState === 'PENDING';

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/me/shopping-list/items/${item.id}`, { method: 'PATCH', body });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm(t(`${k}.removeConfirm`, { name: item.productName }))) return;
    try {
      await api(`/me/shopping-list/items/${item.id}`, { method: 'DELETE' });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <li className="rounded-2xl border border-line bg-white p-4" data-testid="list-item" data-status={pending ? 'pending' : status ?? item.checkState.toLowerCase()}>
      <div className="flex items-start gap-3">
        {!item.requestedIn && <div className="pt-0.5"><Checkbox aria-label={`${t(`${k}.select`)}: ${item.productName}`} label="" checked={selected} onChange={(e) => onSelect(e.target.checked)} /></div>}
        <div className="min-w-0 flex-1">
          <p className="break-words font-semibold text-charcoal-900">{item.productName}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {pending ? (
              <span className="inline-flex items-center gap-1.5 text-muted" data-testid="item-checking"><Spinner small /> {item.stale ? t(`${k}.stale`) : t(`${k}.checkingItem`)}</span>
            ) : status ? (
              <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-1 rounded-full" data-testid="item-badge">
                <StatusBadge status={status} />
                <span className="text-xs font-semibold text-navy-800 underline">{open ? t(`${k}.hideResult`) : t(`${k}.showResult`)}</span>
              </button>
            ) : item.checkState === 'UNAVAILABLE' ? (
              <span className="text-muted">{t(`${k}.unavailableItem`)}</span>
            ) : null}
            {item.categoryOverride && <span className="text-xs text-muted">· {t(`${k}.categoryFixed`)}</span>}
            {item.requestedIn && <span className="text-xs text-muted">· <Link className="underline" href={`/account/shopping-requests/view/?id=${item.requestedIn.requestId}`}>{t(`${k}.requested`, { ref: item.requestedIn.requestNumber })}</Link></span>}
            {item.staffReview && <span className="text-xs text-muted">· {t(`${k}.teamReviewed`, { result: t(`site.shipCheck.status.${item.staffReview.result}`) })}</span>}
          </div>
        </div>
        <label className="w-16 shrink-0 text-xs text-muted">
          {t(`${k}.quantity`)}
          <input type="number" min={1} max={1000} defaultValue={item.quantity} disabled={busy || !!item.requestedIn} aria-label={`${t(`${k}.quantity`)}: ${item.productName}`}
            onBlur={(e) => { const q = Number(e.target.value); if (q >= 1 && q !== item.quantity) void patch({ quantity: q }); }}
            className="mt-0.5 w-full rounded-lg border border-line px-2 py-1.5 text-sm text-charcoal-900" />
        </label>
      </div>
      {open && item.check && (
        <div className="mt-4 space-y-3">
          {item.check.hsCode && item.check.description && (
            <CategoryPanel
              classification={{ hsCode: item.check.hsCode, description: item.check.description, confidence: item.check.confidence, alternatives: [], category: item.check.classifierCategory ?? 'other' }}
              categoryNames={item.check.result.categoryIds.map((id) => data.categories.find((c) => c.id === id)?.name ?? id)}
              selected={item.check.hsCode}
              categories={data.categories}
              chosenCategory={item.categoryOverride}
              busy={busy || !!item.requestedIn}
              onPickCategory={(id) => patch({ categoryOverride: id })}
            />
          )}
          {item.categoryOverride && !item.requestedIn && <button type="button" className="text-sm font-semibold text-navy-800 underline" onClick={() => patch({ categoryOverride: null })}>{t(`${k}.undoCategory`)}</button>}
          <ResultPanel compact result={item.check.result} product={item.productName} category={item.check.description} whatsappNumber={data.whatsappNumber} />
        </div>
      )}
      {error && <div className="mt-2"><Alert tone="error">{error}</Alert></div>}
      {!item.requestedIn && <button type="button" onClick={remove} className="mt-3 text-xs font-semibold text-[#7A3522] underline">{t(`${k}.remove`)}</button>}
    </li>
  );
}

function RequestPanel({ items, destination, onDone }: { items: ShoppingListItem[]; destination: string; onDone: (ref: string, id: string) => void }) {
  const [ack, setAck] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const blocked = items.filter((i) => isNotShippable(i.check?.result.status));
  async function send() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ request: { id: string; requestNumber: string } }>('/me/shopping-list/request', { body: { itemIds: items.map((i) => i.id), acknowledgeNotShippable: ack || undefined, customerNotes: notes || undefined } });
      onDone(res.request.requestNumber, res.request.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="border-accent-400">
      <h2 className="font-bold">{t(`${k}.requestTitle`)}</h2>
      <ul className="mt-2 list-disc pl-5 text-sm">{items.map((i) => <li key={i.id}>{i.productName} × {i.quantity}</li>)}</ul>
      {blocked.length > 0 && (
        <div className="mt-3 rounded-xl border-l-4 border-earth-clay bg-[#F6E1DA] px-4 py-3 text-sm" role="alert" data-testid="request-not-shippable">
          <p className="font-semibold">{t(`${k}.notShippableTitle`, { count: blocked.length, country: countryName(destination) })}</p>
          <ul className="mt-1 list-disc pl-5">{blocked.map((i) => <li key={i.id}>{i.productName}</li>)}</ul>
          <p className="mt-2">{t(`${k}.notShippableBody`)}</p>
          <div className="mt-2"><Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)} label={t(`${k}.acknowledge`)} /></div>
        </div>
      )}
      <div className="mt-3"><Textarea label={t(`${k}.requestNotes`)} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} optional /></div>
      {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
      <Button className="mt-3 w-full sm:w-auto" loading={busy} disabled={blocked.length > 0 && !ack} onClick={send}>{t(`${k}.requestCount`, { count: items.length })}</Button>
    </Card>
  );
}

export default function ShoppingListPage() {
  const { data, error, loading, reload } = useApi<ListResponse>('/me/shopping-list');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [changingDest, setChangingDest] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [sent, setSent] = useState<{ ref: string; id: string }>();
  const [checkingAll, setCheckingAll] = useState(false);

  // Items are checked in the background: refresh while any are still "Checking…".
  const pending = data?.items.some((i) => i.checkState === 'PENDING');
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => void reload(), 2000);
    return () => clearInterval(id);
  }, [pending, reload]);

  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const s = data.summary;
  const chosen = data.items.filter((i) => selected.has(i.id) && !i.requestedIn);

  async function checkAll() {
    setCheckingAll(true);
    try {
      await api('/me/shopping-list/check-all', { body: {} });
      await reload();
    } finally {
      setCheckingAll(false);
    }
  }

  return (
    <>
      <PageHeader title={t(`${k}.title`)} intro={t(`${k}.intro`)} />
      <div className="mx-auto max-w-3xl space-y-5">
        {!data.destination ? (
          <Card>
            <p className="mb-3 text-sm text-muted">{t(`${k}.destinationIntro`)}</p>
            <DestinationPicker data={data} onSaved={() => void reload()} />
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-navy-800 px-4 py-3 text-white">
              <p className="flex items-center gap-2 font-semibold" data-testid="list-destination"><LineIcon d={ICON.carrier} className="h-5 w-5 text-accent-400" />{t(`${k}.shippingTo`, { country: countryName(data.destination) })}</p>
              <button type="button" className="text-sm font-semibold text-accent-300 underline" onClick={() => setChangingDest((v) => !v)}>{t(`${k}.change`)}</button>
            </div>
            {changingDest && <Card><DestinationPicker compact data={data} onSaved={() => { setChangingDest(false); void reload(); }} /></Card>}
            <NoticeBanner notices={data.notices} />
            <AddItem onAdded={() => void reload()} />
            {data.items.length === 0 ? (
              <p className="text-center text-muted">{t(`${k}.empty`)}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3">
                  <p className="text-sm font-semibold text-charcoal-900" data-testid="list-summary">
                    {t(`${k}.summary`, s)}
                    {s.checking > 0 && <span className="ml-1 font-normal text-muted">· {t(`${k}.summaryChecking`, s)}</span>}
                  </p>
                  <Button variant="secondary" loading={checkingAll} onClick={checkAll}>{t(`${k}.checkAll`)}</Button>
                </div>
                <ul className="space-y-3">
                  {data.items.map((i) => (
                    <ItemRow key={`${i.id}-${i.version}`} item={i} data={data} selected={selected.has(i.id)} onChanged={() => void reload()}
                      onSelect={(v) => setSelected((cur) => { const next = new Set(cur); if (v) next.add(i.id); else next.delete(i.id); return next; })} />
                  ))}
                </ul>
                {sent && (
                  <Alert tone="success">
                    {t(`${k}.sent`, { ref: sent.ref })} <Link className="font-semibold underline" href={`/account/shopping-requests/view/?id=${sent.id}`}>{t(`${k}.viewRequest`)}</Link>
                  </Alert>
                )}
                {chosen.length > 0 && !requesting && (
                  <Button className="w-full sm:w-auto" onClick={() => setRequesting(true)}>{t(`${k}.requestCount`, { count: chosen.length })}</Button>
                )}
                {requesting && chosen.length > 0 && (
                  <RequestPanel items={chosen} destination={data.destination} onDone={(ref, id) => { setRequesting(false); setSelected(new Set()); setSent({ ref, id }); void reload(); }} />
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
