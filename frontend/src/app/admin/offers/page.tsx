'use client';

import {
  DEFAULT_OFFER_LINE_CODES,
  OFFER_LINE_CODES,
  OFFER_ORDER_TYPES,
  describeOfferBenefit,
  type Offer,
  type OfferLineCode,
  type OfferOrderType,
  type PersonalOfferCode,
} from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Td, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { inr } from '@/lib/format';

const LINE_LABELS: Record<OfferLineCode, string> = {
  SERVICE_FEE: 'Personal shopping fee',
  HANDLING: 'Receiving and handling fees',
  PACKAGING: 'Forwarding, packaging and repacking',
  STORAGE: 'Extended storage',
  PRODUCT: 'Product price (Shop products, or goods bought for the customer)',
  DOMESTIC_SHIPPING: 'Delivery within India',
  INTERNATIONAL_SHIPPING: 'International shipping (carrier charge)',
  OTHER: 'Other charges',
};

const ORDER_LABELS: Record<OfferOrderType, string> = {
  PERSONAL_SHOPPING: 'Personal shopping',
  INTERNATIONAL_SHIPPING: 'International shipping',
  STORE_ORDER: 'Shop orders',
  GIFT_HAMPER: 'Gift hampers',
};

/** Form state: rupees and dates as typed. */
interface Draft {
  name: string;
  description: string;
  code: string;
  automatic: boolean;
  status: 'ACTIVE' | 'PAUSED';
  benefitType: 'PERCENT' | 'FIXED';
  percent: string;
  maxDiscount: string;
  amount: string;
  eligibleLineCodes: OfferLineCode[];
  orderTypes: OfferOrderType[];
  destinations: string;
  minOrder: string;
  startsAt: string;
  endsAt: string;
  totalLimit: string;
  perCustomerLimit: string;
  firstOrderOnly: boolean;
  budget: string;
  owner: string;
  personalCodes: boolean;
  returnOnRefund: boolean;
}

const rupees = (paise?: number) => (paise === undefined ? '' : String(paise / 100));
const paise = (v: string) => (v.trim() === '' ? undefined : Math.round(Number(v) * 100));
const count = (v: string) => (v.trim() === '' ? undefined : Number(v));
/** The date in India of a stored timestamp, for a date field. */
const istDate = (iso?: string) => (iso ? new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) : '');

function toDraft(o?: Offer): Draft {
  return {
    name: o?.name ?? '',
    description: o?.description ?? '',
    code: o?.code ?? '',
    automatic: o?.automatic ?? false,
    status: o?.status ?? 'ACTIVE',
    benefitType: o?.benefit.type ?? 'PERCENT',
    percent: o?.benefit.type === 'PERCENT' ? String(o.benefit.percent) : '10',
    maxDiscount: o?.benefit.type === 'PERCENT' ? rupees(o.benefit.maxDiscountInr) : '',
    amount: o?.benefit.type === 'FIXED' ? rupees(o.benefit.amountInr) : '',
    eligibleLineCodes: o?.eligibleLineCodes ?? [...DEFAULT_OFFER_LINE_CODES],
    orderTypes: o?.orderTypes ?? [],
    destinations: (o?.destinations ?? []).join(', '),
    minOrder: rupees(o?.minOrderInr),
    startsAt: istDate(o?.startsAt),
    endsAt: istDate(o?.endsAt),
    totalLimit: o?.totalLimit === undefined ? '' : String(o.totalLimit),
    perCustomerLimit: String(o?.perCustomerLimit ?? 1),
    firstOrderOnly: o?.firstOrderOnly ?? false,
    budget: rupees(o?.budgetInr),
    owner: o?.owner ?? '',
    personalCodes: o?.personalCodes ?? false,
    returnOnRefund: o?.returnOnRefund ?? true,
  };
}

function toBody(d: Draft) {
  return {
    name: d.name,
    description: d.description,
    code: d.code,
    automatic: d.automatic,
    status: d.status,
    benefit: d.benefitType === 'PERCENT' ? { type: 'PERCENT', percent: Number(d.percent), maxDiscountInr: paise(d.maxDiscount) } : { type: 'FIXED', amountInr: paise(d.amount) },
    eligibleLineCodes: d.eligibleLineCodes,
    orderTypes: d.orderTypes,
    destinations: d.destinations.split(/[\s,]+/).filter(Boolean).map((c) => c.toUpperCase()),
    minOrderInr: paise(d.minOrder),
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    totalLimit: count(d.totalLimit),
    perCustomerLimit: Number(d.perCustomerLimit || 1),
    firstOrderOnly: d.firstOrderOnly,
    budgetInr: paise(d.budget),
    owner: d.owner,
    personalCodes: d.personalCodes,
    returnOnRefund: d.returnOnRefund,
  };
}

const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));

function Editor({ offer, onDone }: { offer?: Offer; onDone: (saved: boolean) => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(offer));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (offer) await adminApi(`/admin/offers/${offer.id}`, { method: 'PUT', body: { ...toBody(d), expectedVersion: offer.version } });
      else await adminApi('/admin/offers', { body: toBody(d) });
      onDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-accent-400">
      <form onSubmit={save} className="space-y-5" data-testid="offer-editor">
        <h2 className="font-bold">{offer ? `Edit ${offer.name}` : 'New offer'}</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Input label="Name (for staff)" value={d.name} maxLength={80} required onChange={(e) => set({ name: e.target.value })} />
          <Input label="Code customers type" value={d.code} maxLength={20} pattern="[A-Za-z0-9\-]{4,20}" title="4 to 20 letters, digits or hyphens" optional hint="Leave empty for an offer that only applies automatically, or only through personal codes." onChange={(e) => set({ code: e.target.value.toUpperCase() })} />
        </div>
        <Textarea label="Shown to the customer when it applies" value={d.description} maxLength={200} optional onChange={(e) => set({ description: e.target.value })} />
        <div className="flex flex-wrap gap-6">
          <Checkbox label="Apply automatically to everyone who qualifies (no code needed)" checked={d.automatic} onChange={(e) => set({ automatic: e.target.checked })} />
          <Checkbox label="First paid order only" checked={d.firstOrderOnly} onChange={(e) => set({ firstOrderOnly: e.target.checked })} />
          <Checkbox label="Personal single-use codes (generate them after saving)" checked={d.personalCodes} onChange={(e) => set({ personalCodes: e.target.checked })} />
          <Checkbox label="Give the use back when a paid order is fully refunded" checked={d.returnOnRefund} onChange={(e) => set({ returnOnRefund: e.target.checked })} />
        </div>

        <fieldset className="grid gap-4 md:grid-cols-3">
          <legend className="mb-2 text-sm font-semibold">Discount</legend>
          <Select label="Type" value={d.benefitType} onChange={(e) => set({ benefitType: e.target.value as Draft['benefitType'] })}>
            <option value="PERCENT">Percentage off</option>
            <option value="FIXED">Fixed amount off</option>
          </Select>
          {d.benefitType === 'PERCENT' ? (
            <>
              <Input label="Percent off" type="number" min={1} max={100} step={1} value={d.percent} required onChange={(e) => set({ percent: e.target.value })} />
              <Input label="Maximum discount (₹)" type="number" min={1} step="0.01" value={d.maxDiscount} optional onChange={(e) => set({ maxDiscount: e.target.value })} />
            </>
          ) : (
            <Input label="Amount off (₹)" type="number" min={1} step="0.01" value={d.amount} required onChange={(e) => set({ amount: e.target.value })} />
          )}
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Applies to these charges</legend>
          <p className="mb-2 text-xs text-charcoal-600">By default only RootsLocker&apos;s own fees. Product value and carrier charges are passed on to sellers and carriers; include them only for a campaign that is meant to cover them.</p>
          <div className="grid gap-2 md:grid-cols-2">
            {OFFER_LINE_CODES.map((c) => <Checkbox key={c} label={LINE_LABELS[c]} checked={d.eligibleLineCodes.includes(c)} onChange={(e) => set({ eligibleLineCodes: toggle(d.eligibleLineCodes, c, e.target.checked) })} />)}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Order types</legend>
          <p className="mb-2 text-xs text-charcoal-600">None ticked = every order type.</p>
          <div className="flex flex-wrap gap-4">
            {OFFER_ORDER_TYPES.map((o) => <Checkbox key={o} label={ORDER_LABELS[o]} checked={d.orderTypes.includes(o)} onChange={(e) => set({ orderTypes: toggle(d.orderTypes, o, e.target.checked) })} />)}
          </div>
        </fieldset>

        <div className="grid gap-4 md:grid-cols-3">
          <Input label="Starts (India date)" type="date" value={d.startsAt} optional onChange={(e) => set({ startsAt: e.target.value })} />
          <Input label="Ends (India date, inclusive)" type="date" value={d.endsAt} optional onChange={(e) => set({ endsAt: e.target.value })} />
          <Input label="Minimum order total (₹)" type="number" min={1} step="0.01" value={d.minOrder} optional onChange={(e) => set({ minOrder: e.target.value })} />
          <Input label="Total uses" type="number" min={1} step={1} value={d.totalLimit} optional hint="Across all customers." onChange={(e) => set({ totalLimit: e.target.value })} />
          <Input label="Uses per customer" type="number" min={1} max={1000} step={1} value={d.perCustomerLimit} required onChange={(e) => set({ perCustomerLimit: e.target.value })} />
          <Input label="Campaign budget (₹)" type="number" min={1} step="0.01" value={d.budget} optional hint="Stops once the discount given would pass this." onChange={(e) => set({ budget: e.target.value })} />
          <Input label="Customer countries" value={d.destinations} optional placeholder="JP, US, GB" hint="Two-letter codes; empty = everywhere." onChange={(e) => set({ destinations: e.target.value })} />
          <Input label="Influencer or partner" value={d.owner} maxLength={80} optional hint="For reports." onChange={(e) => set({ owner: e.target.value })} />
          <Select label="Status" value={d.status} onChange={(e) => set({ status: e.target.value as Draft['status'] })}>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
          </Select>
        </div>
        {offer && <p className="text-xs text-charcoal-600">Changes apply to new orders only. Orders already placed keep the discount they were given.</p>}
        {/* Next to the buttons: the form is long, and an error at the top would be out of sight. */}
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" loading={busy}>{t('common.save')}</Button>
          <Button type="button" variant="ghost" onClick={() => onDone(false)}>{t('common.cancel')}</Button>
        </div>
      </form>
    </Card>
  );
}

const csvCell = (v: string | undefined) => `"${(v ?? '').replace(/"/g, '""')}"`;

/** Downloads personal codes as a CSV file (code, status, batch, created, used). */
function downloadCsv(offer: Offer, codes: PersonalOfferCode[], suffix: string) {
  const rows = [['Code', 'Status', 'Batch', 'Created', 'Used'], ...codes.map((c) => [c.code, c.status, c.batchId, c.createdAt, c.usedAt ?? ''])];
  const blob = new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${offer.name.replace(/[^A-Za-z0-9]+/g, '-')}-${suffix}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

const CODE_STATUS: Record<PersonalOfferCode['status'], string> = { AVAILABLE: 'Not used', RESERVED: 'On an unpaid order', REDEEMED: 'Used' };

/** Personal single-use codes of one offer: how many are used, generate a new batch, download as CSV. */
function PersonalCodes({ offer, onClose }: { offer: Offer; onClose: () => void }) {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<{ items: PersonalOfferCode[] }>(`/admin/offers/${offer.id}/codes`);
  const [count, setCount] = useState('50');
  const [prefix, setPrefix] = useState('');
  const [busy, setBusy] = useState(false);
  const [genError, setGenError] = useState<string>();
  const [batch, setBatch] = useState<PersonalOfferCode[]>();

  async function generate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setGenError(undefined);
    try {
      const res = await adminApi<{ items: PersonalOfferCode[] }>(`/admin/offers/${offer.id}/codes`, { body: { count: Number(count), prefix } });
      setBatch(res.items);
      void reload();
    } catch (err) {
      setGenError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const items = data?.items ?? [];
  const tally = (st: PersonalOfferCode['status']) => items.filter((c) => c.status === st).length;
  return (
    <div data-testid="personal-codes"><Card className="border-accent-400">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-bold">Personal codes: {offer.name}</h2>
        <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
      </div>
      <p className="mt-1 text-sm text-charcoal-700">Each code works once, for one customer. Send them one per person (win-back, apology, partner gifts); they can&apos;t be shared on coupon sites. The offer&apos;s other rules (dates, charges, limits) still apply.</p>
      {!data && loading ? <Loading /> : !data ? <ErrorState error={error} onRetry={reload} /> : (
        <p className="mt-3 text-sm" data-testid="personal-codes-tally">{items.length} codes · {tally('AVAILABLE')} not used · {tally('RESERVED')} on unpaid orders · {tally('REDEEMED')} used</p>
      )}
      {items.length > 0 && <Button className="mt-2" variant="secondary" onClick={() => downloadCsv(offer, items, 'all-codes')}>Download all codes (CSV)</Button>}
      {can('offers:manage') && (
        <form onSubmit={generate} className="mt-5 grid gap-4 md:grid-cols-3">
          <Input label="How many" type="number" min={1} max={1000} step={1} value={count} required onChange={(e) => setCount(e.target.value)} />
          <Input label="Prefix" value={prefix} maxLength={10} pattern="[A-Za-z0-9]{2,10}" title="2 to 10 letters or digits" required placeholder="COMEBACK" hint="Codes look like COMEBACK-7KQ2M9XA." onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
          <div className="flex items-end"><Button type="submit" loading={busy}>Generate codes</Button></div>
        </form>
      )}
      {genError && <div className="mt-3"><Alert tone="error">{genError}</Alert></div>}
      {batch && (
        <div className="mt-3"><Alert tone="success">
          {batch.length} codes generated.{' '}
          <button type="button" className="underline" onClick={() => downloadCsv(offer, batch, `batch-${batch[0]?.batchId.slice(0, 8)}`)}>Download this batch (CSV)</button>
        </Alert></div>
      )}
      {items.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold">Show codes</summary>
          <ul className="mt-2 grid gap-1 md:grid-cols-2">
            {items.slice(0, 500).map((c) => <li key={c.code}><code>{c.code}</code> <span className="text-charcoal-600">· {CODE_STATUS[c.status]}</span></li>)}
          </ul>
          {items.length > 500 && <p className="mt-2 text-charcoal-600">Showing 500 of {items.length}. Download the CSV for all of them.</p>}
        </details>
      )}
    </Card></div>
  );
}

function dateRange(o: Offer) {
  if (!o.startsAt && !o.endsAt) return 'No end date';
  return `${o.startsAt ? istDate(o.startsAt) : '…'} to ${o.endsAt ? istDate(o.endsAt) : '…'}`;
}

export default function AdminOffers() {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<{ items: Offer[] }>('/admin/offers');
  const [editing, setEditing] = useState<Offer | 'new'>();
  const [codesFor, setCodesFor] = useState<Offer>();
  const [saved, setSaved] = useState(false);
  const done = (ok: boolean) => {
    setEditing(undefined);
    setSaved(ok);
    if (ok) void reload();
  };

  return (
    <RequirePermission permission="offers:read">
      <PageHeader
        title={t('admin.nav.offers')}
        intro="Discount codes, personal single-use codes and automatic offers. One offer applies per order: when a customer's code and an automatic offer both qualify, they get the larger discount. Every change is recorded in the audit log."
        actions={can('offers:manage') && !editing ? <Button onClick={() => setEditing('new')}>+ New offer</Button> : undefined}
      />
      {saved && <div className="mb-4"><Alert tone="success">Offer saved.</Alert></div>}
      {editing && <div className="mb-6"><Editor offer={editing === 'new' ? undefined : editing} onDone={done} /></div>}
      {codesFor && !editing && <div className="mb-6"><PersonalCodes key={codesFor.id} offer={codesFor} onClose={() => setCodesFor(undefined)} /></div>}
      {!data && loading ? <Loading /> : !data ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title="No offers yet." /> : (
        <DataTable head={['Offer', 'Discount', 'Dates', 'Used', 'Discount given', 'Status', '']} caption="Offers and discount codes">
          {data.items.map((o) => (
            <tr key={o.id}>
              <Td label="Offer">
                <span className="font-semibold">{o.code ?? o.name}</span>
                {o.code && <span className="block text-xs text-charcoal-600">{o.name}</span>}
                {o.automatic && <span className="mt-1 block"><Badge tone="blue">Automatic</Badge></span>}
                {o.personalCodes && <span className="mt-1 block"><Badge tone="neutral">Personal codes</Badge></span>}
                {o.owner && <span className="block text-xs text-charcoal-600">Partner: {o.owner}</span>}
              </Td>
              <Td label="Discount">{describeOfferBenefit(o.benefit)}{o.firstOrderOnly && <span className="block text-xs text-charcoal-600">First order only</span>}</Td>
              <Td label="Dates">{dateRange(o)}</Td>
              <Td label="Used">
                {o.usage.redeemed} paid{o.usage.reserved ? ` + ${o.usage.reserved} awaiting payment` : ''}
                {o.totalLimit !== undefined && <span className="block text-xs text-charcoal-600">of {o.totalLimit}</span>}
              </Td>
              <Td label="Discount given">
                {inr(o.usage.redeemedDiscountInr)}
                {o.budgetInr !== undefined && <span className="block text-xs text-charcoal-600">budget {inr(o.budgetInr)}</span>}
              </Td>
              <Td label="Status"><Badge tone={o.status === 'ACTIVE' ? 'green' : 'neutral'}>{o.status === 'ACTIVE' ? 'Active' : 'Paused'}</Badge></Td>
              <Td>
                <div className="flex flex-wrap gap-2">
                  {can('offers:manage') && !o.system && <Button variant="secondary" onClick={() => { setSaved(false); setCodesFor(undefined); setEditing(o); }}>Edit</Button>}
                  {o.system && <span className="text-xs text-charcoal-600">Set in {{ WELCOME: 'Admin → Welcome offer', NEW_YEAR: 'Admin → New Year offer', REFERRAL: 'Admin → RootsLocker Credit' }[o.system]}</span>}
                  {o.personalCodes && <Button variant="secondary" onClick={() => { setEditing(undefined); setCodesFor(o); }}>Codes</Button>}
                </div>
              </Td>
            </tr>
          ))}
        </DataTable>
      )}
    </RequirePermission>
  );
}
