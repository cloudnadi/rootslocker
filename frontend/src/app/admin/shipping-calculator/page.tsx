'use client';

import { DUTY_CATEGORIES, DUTY_DISCLAIMER, GST_STATES, type CalculatorServiceKey, type DutyCategory, type DutyEstimate, type StaffCalculatorResult } from '@rootslocker/shared';
import { useEffect, useMemo, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { adminApi, errorText } from '@/components/admin/common';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { Alert, Badge, Button, Card, Checkbox, Input, PageHeader, Select, Spinner, Textarea, cx } from '@/components/ui';
import { t } from '@/i18n';
import { downloadBase64 } from '@/lib/download';
import { inr } from '@/lib/format';

const SOURCE_LABEL: Record<string, string> = {
  verified_quote: 'Verified rate',
  configured_estimate: 'Our rate card',
  published_tariff_benchmark: 'Published tariff',
  estimated_range: 'Range',
};

/** Rupees typed in a field → paise for the API (blank = not given). */
const paise = (s: string) => (s.trim() && Number(s) > 0 ? Math.round(Number(s) * 100) : undefined);
const num = (s: string) => (s.trim() && Number(s) >= 0 ? Number(s) : undefined);
const int = (s: string) => (s.trim() && Number(s) >= 0 ? Math.floor(Number(s)) : undefined);

const EMPTY = {
  name: '', email: '', phone: '',
  country: '', billedIn: 'DESTINATION' as 'DESTINATION' | 'IN', state: '', gstin: '',
  weight: '', length: '', width: '', height: '',
  items: '', storageDays: '', fragile: '', pickups: '', pickupCarrier: '', declared: '',
  override: '', product: '', domestic: '', insurance: '', otherLabel: '', other: '', discount: '',
};

const CONFIDENCE: Record<string, { label: string; tone: 'green' | 'neutral' | 'accent' }> = {
  GOOD: { label: 'Rates reliable', tone: 'green' },
  FAIR: { label: 'Rates vary by item', tone: 'neutral' },
  LOW: { label: 'Confirm before quoting', tone: 'accent' },
};

const localMoney = (currency: string | undefined, n: number) => `${currency ?? ''} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();

/** The duty estimate under the total: kept apart from it, because the recipient pays it on arrival. */
function DutyPanel({ duty }: { duty: DutyEstimate }) {
  const conf = duty.confidence ? CONFIDENCE[duty.confidence] : undefined;
  return (
    <div className="mt-5 rounded-xl border border-accent-300 bg-accent-50 p-3 text-sm" data-testid="duty-estimate">
      <div className="mb-2 flex items-start justify-between gap-2">
        <h3 className="font-bold">Import duty &amp; taxes at destination</h3>
        {conf && <Badge tone={conf.tone}>{conf.label}</Badge>}
      </div>
      {duty.status === 'NO_RULE' && <p className="text-charcoal-700">No duty rules are set up for this destination (Admin → Configuration → Customs duty estimates).</p>}
      {duty.status === 'NO_VALUE' && <p className="text-charcoal-700">Add the contents and their value to estimate duty.</p>}
      {duty.status === 'INCLUDED' && <p className="text-charcoal-700">Included in this carrier’s price: nothing more to pay on arrival.</p>}
      {(duty.status === 'ESTIMATED' || duty.status === 'NONE_DUE') && (
        <>
          <ul className="space-y-1">
            {duty.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3"><span>{l.label}</span><span className="shrink-0 text-right tabular-nums">{inr(l.amountInr)}<span className="block text-xs text-charcoal-600">{localMoney(duty.currency, l.amountLocal)}</span></span></li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between border-t border-charcoal-900/10 pt-2 font-bold">
            <span>{duty.status === 'ESTIMATED' ? 'Approx. paid by recipient' : 'Likely due'}</span>
            <span className="text-right tabular-nums">{inr(duty.totalInr)}<span className="block text-xs font-normal text-charcoal-600">{localMoney(duty.currency, duty.totalLocal)}</span></span>
          </p>
        </>
      )}
      {duty.reasons.length > 0 && duty.status !== 'NO_RULE' && duty.status !== 'NO_VALUE' && <ul className="mt-2 list-disc pl-4 text-xs text-charcoal-700">{duty.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {duty.note && <p className="mt-2 text-xs text-charcoal-700">{duty.note}</p>}
      <p className="mt-2 text-xs text-charcoal-600">
        {DUTY_DISCLAIMER}
        {duty.lastChecked && <> Rates last checked {duty.lastChecked}{duty.sourceUrl && <> · <a className="underline" href={duty.sourceUrl} target="_blank" rel="noreferrer">source</a></>}.</>}
      </p>
    </div>
  );
}

interface ContentRow { category: DutyCategory; value: string }

function ShippingCalculator() {
  const [f, setF] = useState(EMPTY);
  const [contents, setContents] = useState<ContentRow[]>([]);
  const [gift, setGift] = useState(false);
  const [optionId, setOptionId] = useState<string>();
  const [selected, setSelected] = useState<Partial<Record<CalculatorServiceKey, boolean>>>({});
  const [applyGst, setApplyGst] = useState(true);
  const [notes, setNotes] = useState('');
  const [latest, setResult] = useState<StaffCalculatorResult>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [lastPdf, setLastPdf] = useState<string>();

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const body = useMemo(() => {
    const weight = num(f.weight);
    if (!f.country || !weight) return undefined;
    const [l, w, h] = [num(f.length), num(f.width), num(f.height)];
    return {
      country: f.country,
      ...(f.billedIn === 'IN' ? { billing: { country: 'IN', ...(f.state ? { state: f.state } : {}), ...(f.gstin.trim() ? { gstin: f.gstin.trim() } : {}) } } : {}),
      actualWeightKg: weight,
      ...(l && w && h ? { dimensionsCm: { lengthCm: l, widthCm: w, heightCm: h } } : {}),
      optionId,
      carrierChargeOverrideInr: paise(f.override),
      itemCount: int(f.items),
      storageDays: int(f.storageDays),
      fragileItems: int(f.fragile),
      localPickups: int(f.pickups),
      pickupCarrierInr: paise(f.pickupCarrier),
      declaredValueInr: paise(f.declared),
      contents: contents.some((c) => paise(c.value)) ? contents.filter((c) => paise(c.value)).map((c) => ({ category: c.category, valueInr: paise(c.value)! })) : undefined,
      gift: gift || undefined,
      productValueInr: paise(f.product),
      domesticShippingInr: paise(f.domestic),
      insuranceInr: paise(f.insurance),
      otherCharges: paise(f.other) ? [{ label: f.otherLabel.trim() || 'Other charges', amountInr: paise(f.other)! }] : undefined,
      discountInr: paise(f.discount),
      selected,
      applyGst,
    };
  }, [f, contents, gift, optionId, selected, applyGst]);
  const key = JSON.stringify(body ?? null);

  useEffect(() => {
    if (key === 'null') return;
    const h = setTimeout(() => {
      setLoading(true);
      adminApi<StaffCalculatorResult>('/admin/shipping-calculator', { body: JSON.parse(key) })
        .then((r) => { setResult(r); setError(undefined); })
        .catch((e) => setError(errorText(e)))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(h);
  }, [key]);

  async function downloadPdf() {
    if (!body) return;
    setPdfBusy(true);
    setError(undefined);
    try {
      const customer = { ...(f.name.trim() ? { name: f.name.trim() } : {}), ...(f.email.trim() ? { email: f.email.trim() } : {}), ...(f.phone.trim() ? { phone: f.phone.trim() } : {}) };
      const file = await adminApi<{ reference: string; filename: string; contentType: string; contentBase64: string }>('/admin/shipping-calculator/pdf', {
        body: { ...body, ...(Object.keys(customer).length ? { customer } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) },
      });
      downloadBase64(file);
      setLastPdf(file.reference);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPdfBusy(false);
    }
  }

  // Shown only while the form can be priced (the last answer is kept while a new one loads).
  const result = body ? latest : undefined;
  const reset = () => { setF(EMPTY); setContents([]); setGift(false); setOptionId(undefined); setSelected({}); setApplyGst(true); setNotes(''); setResult(undefined); setLastPdf(undefined); };
  const charges = result?.lines.filter((l) => l.code !== 'TAX' && l.code !== 'DISCOUNT') ?? [];

  return (
    <>
      <PageHeader
        title={t('admin.nav.shippingCalculator')}
        intro="Price a parcel with every service that applies, from the current fees in Configuration. Switch services on or off, then download a PDF estimate for the customer. Nothing is saved or sent."
        actions={<Button variant="secondary" onClick={reset}>Start over</Button>}
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Card>
            <h2 className="mb-4 text-lg font-bold">Customer and destination</h2>
            <div className="grid gap-4 md:grid-cols-3">
              <Input label="Customer name" value={f.name} onChange={set('name')} optional hint="Printed on the PDF" />
              <Input label="Email" type="email" value={f.email} onChange={set('email')} optional />
              <Input label="Phone" value={f.phone} onChange={set('phone')} optional />
              <CountrySelect label="Destination country" value={f.country} onChange={(e) => { set('country')(e); setOptionId(undefined); }} />
              <Select label="Customer is billed in" value={f.billedIn} onChange={(e) => setF((s) => ({ ...s, billedIn: e.target.value as 'DESTINATION' | 'IN' }))} hint="Decides how GST applies">
                <option value="DESTINATION">The destination country</option>
                <option value="IN">India</option>
              </Select>
              {f.billedIn === 'IN' && (
                <Select label="State" value={f.state} onChange={set('state')}>
                  <option value="">— select —</option>
                  {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </Select>
              )}
              {f.billedIn === 'IN' && <Input label="Customer GSTIN" value={f.gstin} onChange={set('gstin')} optional maxLength={15} />}
            </div>
          </Card>

          <Card>
            <h2 className="mb-4 text-lg font-bold">Parcel</h2>
            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
              <Input label="Actual weight (kg)" type="number" min={0} max={100} step="0.01" value={f.weight} onChange={set('weight')} />
              <Input label="Length (cm)" type="number" min={0} step="0.1" value={f.length} onChange={set('length')} optional />
              <Input label="Width (cm)" type="number" min={0} step="0.1" value={f.width} onChange={set('width')} optional />
              <Input label="Height (cm)" type="number" min={0} step="0.1" value={f.height} onChange={set('height')} optional />
              <Input label="Items received" type="number" min={0} step="1" value={f.items} onChange={set('items')} optional hint="For the receiving fee per item" />
              <Input label="Days in storage" type="number" min={0} step="1" value={f.storageDays} onChange={set('storageDays')} optional hint="Only days after the free period are charged" />
              <Input label="Fragile items to protect" type="number" min={0} step="1" value={f.fragile} onChange={set('fragile')} optional />
              <Input label="Pickups arranged" type="number" min={0} step="1" value={f.pickups} onChange={set('pickups')} optional hint="The arrangement fee is charged per pickup" />
              <Input label="Pickup carrier charge (₹)" type="number" min={0} step="0.01" value={f.pickupCarrier} onChange={set('pickupCarrier')} optional hint="The courier's actual charge" />
              <Input label="Declared value (₹)" type="number" min={0} step="0.01" value={f.declared} onChange={set('declared')} optional hint="Printed on the PDF. Used for the duty estimate when no contents are listed" />
            </div>
          </Card>

          <Card>
            <h2 className="mb-1 text-lg font-bold">Contents for customs</h2>
            <p className="mb-4 text-sm text-charcoal-600">What is in the parcel and what it is worth, to estimate the duty and import tax the recipient pays on arrival. It is not added to RootsLocker’s total.</p>
            <div className="space-y-3">
              {contents.map((c, i) => (
                <div key={i} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_160px_auto]">
                  <Select label="Category" value={c.category} onChange={(e) => setContents((l) => l.map((x, j) => (j === i ? { ...x, category: e.target.value as DutyCategory } : x)))}>
                    {DUTY_CATEGORIES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                  </Select>
                  <Input label="Value (₹)" type="number" min={0} step="0.01" value={c.value} onChange={(e) => setContents((l) => l.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                  <Button type="button" variant="secondary" onClick={() => setContents((l) => l.filter((_, j) => j !== i))}>Remove</Button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <Button type="button" variant="secondary" onClick={() => setContents((l) => [...l, { category: l.length ? 'other' : 'food', value: '' }])}>Add contents</Button>
              <Checkbox label="Sent as a personal gift (gift allowances apply)" checked={gift} onChange={(e) => setGift(e.target.checked)} />
            </div>
          </Card>

          <Card>
            <h2 className="mb-1 text-lg font-bold">Shipping option</h2>
            <p className="mb-4 text-sm text-charcoal-600">From the website’s rate data and each carrier’s rate card. Choose one, or enter the price a carrier quoted.</p>
            {!body && <p className="text-sm text-charcoal-600">Choose a destination and enter the weight to see the options.</p>}
            {body && result && result.options.length === 0 && <Alert tone="warning">No rate covers this parcel. Enter the carrier’s quoted charge below.</Alert>}
            {body && result && result.options.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="sr-only">Shipping option</legend>
                {result.options.map((o) => {
                  const checked = result.option?.id === o.id;
                  return (
                    <label key={o.id} className={cx('flex cursor-pointer flex-wrap items-center gap-3 rounded-xl border p-3 text-sm', checked ? 'border-navy-700 bg-navy-50' : 'border-charcoal-900/15 hover:border-charcoal-900/30')}>
                      <input type="radio" name="option" className="accent-navy-800" checked={checked} onChange={() => setOptionId(o.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">{o.label}</span>
                        <span className="block text-xs text-charcoal-600">
                          {[o.serviceType && o.serviceType.charAt(0) + o.serviceType.slice(1).toLowerCase(), o.chargeableWeightKg && `${o.chargeableWeightKg} kg chargeable`, o.transitDays && `${o.transitDays.min}–${o.transitDays.max} business days`, o.range && `between the ${o.range.fromKg} and ${o.range.toKg} kg prices (upper used)`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <Badge tone={o.source === 'verified_quote' ? 'green' : 'neutral'}>{SOURCE_LABEL[o.source] ?? o.source}</Badge>
                      <span className="w-28 text-right font-semibold tabular-nums">{inr(o.carrierInr + o.fuelInr)}</span>
                    </label>
                  );
                })}
              </fieldset>
            )}
            <div className="mt-4 max-w-xs">
              <Input label="Carrier charge quoted (₹)" type="number" min={0} step="0.01" value={f.override} onChange={set('override')} optional hint="Replaces the rate above; the handling fee is worked out on it" />
            </div>
          </Card>

          <Card>
            <h2 className="mb-4 text-lg font-bold">Other charges</h2>
            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
              <Input label="Product price — Personal Shopper (₹)" type="number" min={0} step="0.01" value={f.product} onChange={set('product')} optional hint="Adds the product cost and the personal shopping fee" />
              <Input label="India domestic shipping (₹)" type="number" min={0} step="0.01" value={f.domestic} onChange={set('domestic')} optional />
              <Input label="Insurance (₹)" type="number" min={0} step="0.01" value={f.insurance} onChange={set('insurance')} optional hint="The premium agreed with the customer" />
              <Input label="Other charge label" value={f.otherLabel} onChange={set('otherLabel')} optional maxLength={80} />
              <Input label="Other charge (₹)" type="number" min={0} step="0.01" value={f.other} onChange={set('other')} optional />
              <Input label="Discount (₹)" type="number" min={0} step="0.01" value={f.discount} onChange={set('discount')} optional hint="Taken off before GST" />
            </div>
          </Card>

          <Card>
            <h2 className="mb-1 text-lg font-bold">Services</h2>
            <p className="mb-4 text-sm text-charcoal-600">Every service RootsLocker charges for. Tick what the customer will pay for; services that do not apply to this parcel are greyed out.</p>
            {!result && <p className="text-sm text-charcoal-600">Enter the destination and weight first.</p>}
            {result && (
              <ul className="divide-y divide-charcoal-900/10">
                {result.services.map((s) => (
                  <li key={s.key} className={cx('flex items-start gap-3 py-3', !s.available && 'opacity-50')}>
                    <div className="flex-1">
                      <Checkbox
                        label={<span className="font-semibold">{s.label}</span>}
                        checked={s.available && (selected[s.key] ?? s.selected)}
                        disabled={!s.available}
                        onChange={(e) => setSelected((x) => ({ ...x, [s.key]: e.target.checked }))}
                      />
                      <p className="ml-7 text-xs text-charcoal-600">{s.basis}</p>
                    </div>
                    <span className={cx('w-28 text-right text-sm tabular-nums', s.selected ? 'font-semibold' : 'text-charcoal-500 line-through')}>{s.available ? inr(s.amountInr) : '—'}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-bold">Estimate</h2>
              {loading && <Spinner small />}
            </div>
            {!result && <p className="text-sm text-charcoal-600">The total appears here as you fill in the parcel.</p>}
            {result && (
              <div className="text-sm">
                <ul className="space-y-1.5">
                  {charges.map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="text-charcoal-800">{l.label}</span><span className="shrink-0 tabular-nums">{inr(l.amount)}</span></li>)}
                  {!charges.length && <li className="text-charcoal-600">No services selected.</li>}
                </ul>
                <div className="mt-3 space-y-1 border-t border-charcoal-900/10 pt-3">
                  <p className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{inr(result.subtotalInr)}</span></p>
                  {result.discountInr > 0 && <p className="flex justify-between"><span>Discount</span><span className="tabular-nums">−{inr(result.discountInr)}</span></p>}
                  {result.gst.applied && result.gst.cgstInr > 0 && <p className="flex justify-between"><span>CGST</span><span className="tabular-nums">{inr(result.gst.cgstInr)}</span></p>}
                  {result.gst.applied && result.gst.sgstInr > 0 && <p className="flex justify-between"><span>SGST</span><span className="tabular-nums">{inr(result.gst.sgstInr)}</span></p>}
                  {result.gst.applied && result.gst.igstInr > 0 && <p className="flex justify-between"><span>IGST</span><span className="tabular-nums">{inr(result.gst.igstInr)}</span></p>}
                  {result.gst.applied && result.gst.totalInr === 0 && charges.length > 0 && <p className="flex justify-between text-charcoal-600"><span>GST</span><span>None on these services</span></p>}
                </div>
                <p className="mt-3 flex justify-between border-t border-charcoal-900/10 pt-3 text-base font-bold"><span>Estimated total</span><span className="tabular-nums">{inr(result.totalInr)}</span></p>
                {result.gst.applied && result.gst.zeroRatedInr > 0 && <p className="mt-2 text-xs text-charcoal-600">{inr(result.gst.zeroRatedInr)} is an export of services: zero-rated, no GST.</p>}
                <div className="mt-4"><Checkbox label="Add GST (as the quotation and invoice will)" checked={applyGst} onChange={(e) => setApplyGst(e.target.checked)} /></div>
                {result.duty && <DutyPanel duty={result.duty} />}
              </div>
            )}
            <div className="mt-4"><Textarea label="Notes on the PDF" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} optional maxLength={1000} /></div>
            {error && <div className="mt-4"><Alert tone="error">{error}</Alert></div>}
            <Button className="mt-4 w-full" onClick={downloadPdf} loading={pdfBusy} disabled={!result || !charges.length || loading}>Download PDF estimate</Button>
            {lastPdf && <p className="mt-2 text-xs text-charcoal-600" aria-live="polite">Downloaded {lastPdf}. Valid for {result?.validityDays} days.</p>}
          </Card>
        </aside>
      </div>
    </>
  );
}

export default function ShippingCalculatorPage() {
  return <RequirePermission permission="calculator:use"><ShippingCalculator /></RequirePermission>;
}
