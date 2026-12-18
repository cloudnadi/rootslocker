'use client';

import { CHARGE_KINDS, CHARGE_KIND_LABELS, COUNTRIES, DEFAULT_PLACE_RULES, DEFAULT_SAC_BY_KIND, GST_CATEGORIES, GST_STATES, gstApplyTo, gstTreatmentOf, withGstTreatment, withoutRetiredKinds, type GstApplyTo, type GstCategory, type GstTreatment, type PlaceRule, type PlatformConfig } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, ErrorState, Input, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';

type Config = PlatformConfig & { warnings: string[] };

const MONEY_FIELDS: [keyof PlatformConfig, string][] = [
  ['minimumServiceFeeInr', 'Personal Shopper minimum fee per request (₹)'],
  ['packagingFeeInr', 'Forwarding & consolidation fee per outbound shipment (₹)'],
  ['handlingFeeInr', 'Receiving fee per item (₹, 0 = included in consolidation)'],
  ['repackFeeInr', 'Repacking: remove seller boxes, per shipment (₹)'],
  ['fragileProtectionPerItemInr', 'Repacking: extra protection for fragile items, per item (₹)'],
  ['shippingHandlingFeeMinInr', 'Shipping handling fee minimum (₹)'],
  ['conciergeFeeFromInr', 'Local Sourcing & Concierge from (₹ per request)'],
  ['giftPackagingFromInr', 'Gift preparation from (₹)'],
  ['localPickupFeeInr', 'Pickup arrangement fee per pickup (₹, added to the courier\'s charge; 0 = none)'],
  ['storageFeePerDayInr', 'Storage fee per locker per day (₹)'],
  ['minimumShipmentValueInr', 'Minimum shipment value (₹)'],
  ['giftLocalDeliveryFeeInr', 'Gift hamper delivery within India (₹)'],
];
const NUMBER_FIELDS: [keyof PlatformConfig, string][] = [
  ['personalShoppingFeePct', 'Personal Shopper fee (% of product value)'],
  ['personalShopperPriceTolerancePct', 'Personal Shopper: allowed price difference (± % of quoted product price)'],
  ['shippingHandlingFeePct', 'Shipping handling fee (% of carrier cost)'],
  ['freeStorageDays', 'Free storage days'],
  ['storageReminderDaysBefore', 'Storage reminder (days before deadline)'],
  ['quotationValidityDays', 'Quotation validity (days)'],
  ['offerHoldHours', 'Discount hold on unpaid orders (hours)'],
  ['giftMinLeadDays', 'Gift hampers: minimum days before delivery'],
  ['giftMessageMaxLength', 'Gift message max length (characters)'],
];
/** Structured sections edited as JSON (validated server-side by strict schemas). */
const JSON_FIELDS: [keyof PlatformConfig, string][] = [
  ['exchangeRates', 'Exchange rates (INR per 1 unit)'],
  ['carriers', 'Carriers, service levels & rate cards (INR paise)'],
  ['customsDuty', 'Customs duty estimates (per destination; shown in the shipping calculator and on shipping quotations)'],
  ['countryRestrictions', 'Country restrictions (country → blocked restriction flags)'],
  ['serviceAvailability', 'Website service availability (AVAILABLE · ENQUIRE · COMING_SOON · DISABLED)'],
  ['notificationTemplates', 'Notification template overrides'],
  ['business', 'Business & legal details (shown on legal pages; grievance officer is required in India)'],
  ['warehouse', 'India warehouse address'],
  ['giftLocalDeliveryDays', 'Gift delivery within India: typical days { min, max }'],
];

const DUTY_HINT =
  'Approximations only: the recipient pays duty to the carrier or customs, RootsLocker never charges it. "enabled" shows estimates in the shipping calculator; "showOnQuotations" also shows them to customers under a shipping quotation total. One row per country; money is in the row\'s "currency" (major units). "dutyFreeUpTo" / "taxFreeUpTo": goods value at or below which nothing is due (0 = always due). "taxPct" (VAT/GST) and "foodTaxPct" (reduced rate on food). "valueBasis": GOODS or GOODS_AND_SHIPPING (CIF). "dutyPct" by category: food, spices_tea, ghee, ayurvedic, cosmetics, clothing, jewellery, electronics, books, handicrafts, other (missing categories use "other"). Optional: "giftAllowance", "lowValueDutyPerLine" (EU €3 per item line), "taxableValuePct" (Japan 60), "extraDutyPct", "waiveIfTotalBelow", "clearanceFee", "inrPerUnit" (used when Exchange rates has no rate for the currency). Update "lastChecked" (YYYY-MM-DD) and "confidence" (GOOD | FAIR | LOW) whenever you check a row.';

const CARRIER_HINT =
  'Zones use EITHER "steps" OR "baseInr" + "perKgInr" (paise; ₹1 = 100). A step covers weights up to "upToKg" with a fixed "amountInr" or a "ratePerKgInr" (rate × weight); "fromKg" on the first step sets a minimum weight; nothing outside the steps is priced. Per carrier: "serviceType" (ECONOMY | EXPRESS — needed for custom vendor services), "weightStepKg" (rounding, default 0.5), "dutiesIncluded", "validUntil" (YYYY-MM-DD), "extraCharges" (shown to customers) and "vendor" (internal only). The cheapest covering service is shown.';

interface FxResult {
  status: 'UPDATED' | 'UNCHANGED' | 'DISABLED' | 'FAILED';
  asOf?: string;
  applied: Record<string, { from?: number; to: number }>;
  held: Record<string, { current: number; proposed: number; changePct: number }>;
  missing: string[];
  error?: string;
}

/** Runs the exchange-rate update now (works even when the daily update is off). */
function FxRefresh({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FxResult>();
  const [error, setError] = useState<string>();
  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await adminApi<FxResult>('/admin/config/exchange-rates/refresh', { method: 'POST', body: {} });
      setResult(r);
      if (r.status === 'UPDATED') onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const applied = result ? Object.entries(result.applied) : [];
  const held = result ? Object.entries(result.held) : [];
  return (
    <div className="mt-4 space-y-3">
      <Button type="button" variant="secondary" loading={busy} onClick={run}>Update rates now</Button>
      <p className="text-xs text-charcoal-600">Save any other changes first — updating rates creates a new configuration version.</p>
      {error && <Alert tone="error">{error}</Alert>}
      {result?.status === 'FAILED' && <Alert tone="error">Could not reach the exchange-rate source: {result.error}. Existing rates were kept.</Alert>}
      {result && result.status !== 'FAILED' && (
        <Alert tone={held.length ? 'warning' : 'success'}>
          {result.asOf && <span className="block">Source rates dated {result.asOf}.</span>}
          {applied.length ? (
            <span className="block">Updated: {applied.map(([c, a]) => `${c} ${a.from ?? '—'} → ${a.to}`).join(' · ')}</span>
          ) : (
            <span className="block">No changes to apply.</span>
          )}
          {held.length > 0 && (
            <span className="block">Held for review (moved more than allowed): {held.map(([c, h]) => `${c} ${h.current} → ${h.proposed} (${h.changePct}%)`).join(' · ')}. Enter them manually below if correct.</span>
          )}
          {result.missing.length > 0 && <span className="block">Not available from the source: {result.missing.join(', ')}.</span>}
        </Alert>
      )}
    </div>
  );
}

/** The admin's names for the GST switches (Admin → GST on). */
const GST_CATEGORY_LABELS: Record<GstCategory, string> = {
  serviceCharges: 'Service charges — our fees: personal shopping, receiving, shipping handling, forwarding & consolidation, repacking, storage, other charges',
  carrierCharges: 'Carrier charges — the international carrier’s charge (India Post, FedEx…), fuel included',
  domesticShipping: 'Domestic shipping — courier charges within India (seller to our address)',
  productPrice: 'Goods we sell — Shop products and hampers (a Personal Shopper product cost is a pure agent reimbursement and never carries GST)',
};

const GST_TREATMENT_LABELS: Record<GstTreatment | 'CUSTOM', { label: string; hint: string }> = {
  SERVICES_ONLY: { label: 'Services only', hint: 'GST on RootsLocker’s own fees only. The carrier’s charge and domestic courier charges are passed on without GST.' },
  TOTAL_COST: { label: 'Total cost', hint: 'GST on the whole shipping cost: our fees, the carrier’s charge (fuel included) and domestic courier charges.' },
  CUSTOM: { label: 'Custom', hint: 'The switches below are set individually.' },
};

/**
 * "GST treatment": Services only or Total cost in one step, while the tax adviser confirms which applies. It sets the
 * "GST on" switches below (which every GST calculation uses); changing a switch by hand shows Custom. The product
 * price switch is separate: neither treatment changes it.
 */
function GstSwitches({ initial }: { initial: GstApplyTo }) {
  const [on, setOn] = useState<GstApplyTo>(initial);
  const treatment = gstTreatmentOf(on);
  return (
    <fieldset className="md:col-span-3 rounded-xl border border-line p-4" data-testid="gst-treatment">
      <legend className="px-1 text-sm font-semibold text-charcoal-900">GST treatment</legend>
      <div className="grid gap-4 md:grid-cols-3">
        <Select label="Charge GST on" value={treatment} onChange={(e) => e.target.value !== 'CUSTOM' && setOn(withGstTreatment(on, e.target.value as GstTreatment))}>
          <option value="SERVICES_ONLY">{GST_TREATMENT_LABELS.SERVICES_ONLY.label}</option>
          <option value="TOTAL_COST">{GST_TREATMENT_LABELS.TOTAL_COST.label}</option>
          {treatment === 'CUSTOM' && <option value="CUSTOM">{GST_TREATMENT_LABELS.CUSTOM.label}</option>}
        </Select>
        <p className="md:col-span-2 self-end text-sm text-charcoal-700">{GST_TREATMENT_LABELS[treatment].hint}</p>
      </div>
      <p className="mb-3 mt-4 text-xs text-charcoal-600">GST on each kind of charge, for customers in India and for hub services in Kerala. Where each line is supplied decides the rest (tax adviser, Dec 2026, see below): fees and the carrier charge are zero-rated exports for customers abroad whatever is ticked. This applies to the tax line on new quotations and to tax invoices; quotations already sent keep their tax line. Discounts and RootsLocker Credit do not lower the GST charged.</p>
      <div className="grid gap-2 md:grid-cols-2">
        {GST_CATEGORIES.map((k) => (
          <Checkbox key={k} name={`gstOn:${k}`} checked={on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} label={GST_CATEGORY_LABELS[k]} />
        ))}
      </div>
    </fieldset>
  );
}

const PLACE_RULE_TEXT: Record<PlaceRule, string> = {
  SUPPLIER: 'Kerala, always CGST + SGST (also for customers abroad)',
  CUSTOMER: 'Customer’s location: abroad zero-rated export, Kerala CGST + SGST, other state IGST',
  CARRIER: 'Abroad zero-rated export; in India CGST + SGST (IGST for a customer GST-registered in another state)',
  GOODS: 'Delivery address: export of goods, Kerala CGST + SGST, other state IGST',
  PURE_AGENT: 'Outside GST (pure agent reimbursement, no mark-up)',
  NONE: 'No GST',
};

/** How each kind of charge is taxed, for customers abroad and in India, with the saved overrides applied. */
function GstPlaceRules({ gst }: { gst: PlatformConfig['gst'] }) {
  const rule = (where: 'abroad' | 'india', k: (typeof CHARGE_KINDS)[number]) => gst.placeRules?.[where]?.[k] ?? DEFAULT_PLACE_RULES[where][k];
  return (
    <details className="md:col-span-3 rounded-xl border border-line p-4" data-testid="gst-place-rules">
      <summary className="cursor-pointer text-sm font-semibold text-charcoal-900">Place of supply by kind of charge</summary>
      <table className="mt-3 w-full text-left text-sm">
        <tbody>
          {CHARGE_KINDS.map((k) => (
            <tr key={k} className="border-t border-line">
              <td className="py-1.5 pr-4 font-medium">{CHARGE_KIND_LABELS[k]}</td>
              <td className="py-1.5 pr-4 text-charcoal-700">Abroad: {PLACE_RULE_TEXT[rule('abroad', k)]}</td>
              <td className="py-1.5 pr-4 text-charcoal-700">India: {PLACE_RULE_TEXT[rule('india', k)]}</td>
              <td className="py-1.5 font-mono text-xs text-charcoal-600">{gst.sacByKind?.[k] ?? DEFAULT_SAC_BY_KIND[k]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-charcoal-600">Treatments pending the CA’s written confirmation (hub services for customers in another state, forwarding, shipping handling) are changed in “Place of supply rules” below, without a code change. An order with domestic and export lines gets two invoices.</p>
    </details>
  );
}

export default function ConfigPage() {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<Config>('/admin/config');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const editable = can('config:write');

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const body: Record<string, unknown> = { expectedVersion: data!.version };
      for (const [k] of MONEY_FIELDS) body[k] = Math.round(Number(f.get(k)) * 100);
      for (const [k] of NUMBER_FIELDS) body[k] = Number(f.get(k));
      body.storagePolicyConfirmed = f.get('storagePolicyConfirmed') === 'on';
      body.repackEffects = {
        removeBoxesWeightPct: { minPct: Number(f.get('repackBoxesMinPct')), maxPct: Number(f.get('repackBoxesMaxPct')) },
        fragileWeightGramsPerItem: Number(f.get('repackFragileGrams')),
        giftWeightGrams: Number(f.get('repackGiftGrams')),
      };
      body.fxAutoUpdate = {
        enabled: f.get('fxEnabled') === 'on',
        marginPct: Number(f.get('fxMarginPct')),
        maxDailyChangePct: Number(f.get('fxMaxChangePct')),
      };
      body.enquiryAcknowledgements = f.get('enquiryAcknowledgements') === 'on';
      body.enquiryAlertEmails = String(f.get('enquiryAlertEmails')).split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
      body.supportedCurrencies = String(f.get('supportedCurrencies')).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
      const gstJson = (name: string, label: string) => {
        try {
          return JSON.parse(String(f.get(name)) || '{}');
        } catch {
          throw new Error(`${label}: invalid JSON`);
        }
      };
      body.gst = {
        gstin: String(f.get('gstin')).trim().toUpperCase(),
        stateCode: String(f.get('gstStateCode')),
        invoicePrefix: String(f.get('invoicePrefix')).trim().toUpperCase(),
        defaultRatePct: Number(f.get('gstDefaultRatePct')),
        rateByCode: gstJson('gstRateByCode', 'GST rate by line type'),
        sacByCode: gstJson('gstSacByCode', 'SAC/HSN code by line type'),
        sacByKind: Object.fromEntries(Object.entries(gstJson('gstSacByKind', 'SAC/HSN code by kind of charge') as Record<string, string>).filter(([, v]) => String(v).trim() !== '').map(([k, v]) => [k, String(v).trim()])),
        exportZeroRated: f.get('gstExportZeroRated') === 'on',
        lutNumber: String(f.get('lutNumber')).trim() || undefined,
        invoiceNotes: String(f.get('invoiceNotes')).trim() || undefined,
        applyTo: Object.fromEntries(GST_CATEGORIES.map((k) => [k, f.get(`gstOn:${k}`) === 'on'])) as unknown as GstApplyTo,
        placeRules: gstJson('gstPlaceRules', 'Place of supply rules'),
      };
      for (const [k, label] of JSON_FIELDS) {
        try {
          body[k] = JSON.parse(String(f.get(k)));
        } catch {
          throw new Error(`${label}: invalid JSON`);
        }
      }
      // The on/off switches win over any "enabled" typed into the carriers JSON.
      if (Array.isArray(body.carriers)) {
        body.carriers = (body.carriers as { code: string; enabled: boolean; forwardingFeeInr?: number; shippingHandlingFeePct?: number }[]).map((c) => {
          const known = data!.carriers.some((x) => x.code === c.code);
          const pctField = known ? String(f.get(`carrierHandlingPct:${c.code}`) ?? '').trim() : undefined;
          // Carriers no longer have their own forwarding fee (one platform-wide fee): an old stored value is dropped here.
          const { forwardingFeeInr: _drop, shippingHandlingFeePct: _dropPct, ...rest } = c;
          // A blank handling % means "use the platform-wide shipping handling fee %".
          const pct = pctField === undefined ? c.shippingHandlingFeePct : pctField === '' ? undefined : Number(pctField);
          if (pct !== undefined && !(pct >= 0 && pct <= 100)) throw new Error(`${c.code}: shipping handling fee must be a percentage from 0 to 100`);
          return { ...rest, enabled: known ? f.get(`carrierEnabled:${c.code}`) === 'on' : c.enabled, ...(pct !== undefined ? { shippingHandlingFeePct: pct } : {}) };
        });
      }
      await adminApi('/admin/config', { method: 'PUT', body });
      setMsg({ tone: 'success', text: 'Configuration saved. Change recorded in the audit log.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error && !('status' in err) ? err.message : errorText(err) });
    }
  }

  return (
    <RequirePermission permission="config:read">
      <PageHeader title={t('admin.nav.config')} intro={`Version ${data.version} · last updated ${data.updatedAt.slice(0, 16).replace('T', ' ')} by ${data.updatedBy}`} />
      {data.warnings.map((w) => <div key={w} className="mb-3"><Alert tone="warning">{t(`admin.configWarnings.${w}`)}</Alert></div>)}
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <form onSubmit={save} key={data.version}>
        <fieldset disabled={!editable} className="space-y-6">
          <Card>
            <h2 className="mb-4 font-bold">Fees & storage</h2>
            <div className="grid gap-4 md:grid-cols-3">
              {NUMBER_FIELDS.map(([k, label]) => <Input key={k} name={k} type="number" step="0.01" label={label} defaultValue={String(data[k])} required />)}
              {MONEY_FIELDS.map(([k, label]) => <Input key={k} name={k} type="number" step="0.01" label={label} defaultValue={String((data[k] as number) / 100)} required />)}
            </div>
            <div className="mt-4">
              <Checkbox name="storagePolicyConfirmed" defaultChecked={data.storagePolicyConfirmed} label="Storage policy confirmed — show the free-storage period on the website and legal pages" />
            </div>
          </Card>
          <Card>
            <h2 className="font-bold">Repacking: effect on weight (estimates shown to customers)</h2>
            <p className="mt-1 text-sm text-charcoal-600">Used on the “ship selected” step to show how each repacking option may change the weight. Customers always see these as estimates; the fees are the repacking amounts above and the gift preparation starting price.</p>
            <div className="mt-4 grid gap-4 md:grid-cols-4">
              <Input name="repackBoxesMinPct" type="number" step="0.5" min="-60" max="0" label="Remove boxes: larger saving (%)" hint="Negative, e.g. -12" defaultValue={String(data.repackEffects.removeBoxesWeightPct.minPct)} required />
              <Input name="repackBoxesMaxPct" type="number" step="0.5" min="-60" max="0" label="Remove boxes: smaller saving (%)" hint="Negative, e.g. -4" defaultValue={String(data.repackEffects.removeBoxesWeightPct.maxPct)} required />
              <Input name="repackFragileGrams" type="number" step="1" min="0" label="Extra protection: grams added per item" defaultValue={String(data.repackEffects.fragileWeightGramsPerItem)} required />
              <Input name="repackGiftGrams" type="number" step="1" min="0" label="Gift preparation: grams added" defaultValue={String(data.repackEffects.giftWeightGrams)} required />
            </div>
          </Card>
          <Card>
            <h2 className="font-bold">Exchange rates</h2>
            <p className="mt-1 text-sm text-charcoal-600">
              {data.exchangeRatesUpdatedAt
                ? `Last updated ${data.exchangeRatesUpdatedAt.slice(0, 16).replace('T', ' ')} UTC — ${data.exchangeRatesSource ?? ''}`
                : 'Not updated yet.'}
            </p>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <div className="md:col-span-3">
                <Checkbox name="fxEnabled" defaultChecked={data.fxAutoUpdate.enabled} label="Update automatically every day (09:00 IST) from ECB reference rates" />
              </div>
              <Input name="fxMarginPct" type="number" step="0.1" min="0" max="20" label="Margin (%)" hint="Lowers each market rate so converted prices cover card/bank conversion costs." defaultValue={String(data.fxAutoUpdate.marginPct)} required />
              <Input name="fxMaxChangePct" type="number" step="0.5" min="0.5" max="50" label="Hold if a rate moves more than (%)" hint="Larger moves are not applied; the team is e-mailed to review." defaultValue={String(data.fxAutoUpdate.maxDailyChangePct)} required />
            </div>
            {editable && <FxRefresh onDone={reload} />}
          </Card>
          <Card>
            <h2 className="font-bold">GST invoices</h2>
            <p className="mt-1 text-sm text-charcoal-600">
              A tax invoice is issued automatically when a payment is marked paid. Invoices need a valid GSTIN and the state code it belongs to. The defaults below are a starting point: confirm the rates, SAC codes and how exports are treated with your tax adviser.
            </p>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <Input name="gstin" label="GSTIN" defaultValue={data.gst.gstin} maxLength={15} optional hint="15 characters. Leave empty until registered; invoices are not issued without it." />
              <Select name="gstStateCode" label="State of registration" defaultValue={data.gst.stateCode}>
                <option value="">Not set</option>
                {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
              </Select>
              <Input name="invoicePrefix" label="Invoice number prefix" defaultValue={data.gst.invoicePrefix} maxLength={3} required hint="1-3 letters or digits. Domestic invoices are numbered RL/26-27/D/00001 and invoices with a zero-rated export RL/26-27/E/00001; both restart each financial year (April to March)." />
              <Input name="gstDefaultRatePct" type="number" step="0.01" min="0" max="40" label="Default GST rate (%)" defaultValue={String(data.gst.defaultRatePct)} required hint="Used when a quotation carries no tax line: the amounts are treated as including GST at this rate." />
              <Input name="lutNumber" label="LUT ARN (for zero-rated exports)" defaultValue={data.gst.lutNumber ?? ''} optional hint="Printed on invoices with an export line: “Supply meant for export under LUT without payment of IGST”." />
              <div className="md:col-span-1 self-end">
                <Checkbox name="gstExportZeroRated" defaultChecked={data.gst.exportZeroRated} label="Show services to customers outside India as zero-rated exports" />
              </div>
              <GstSwitches key={data.version} initial={gstApplyTo(data.gst)} />
              <GstPlaceRules gst={data.gst} />
              <div className="md:col-span-3"><Textarea name="invoiceNotes" label="Text at the bottom of every invoice" defaultValue={data.gst.invoiceNotes ?? ''} optional rows={3} hint="For example bank details or a declaration." /></div>
              <div className="md:col-span-3 grid gap-4 md:grid-cols-2">
                <Textarea name="gstPlaceRules" label="Place of supply rules (JSON)" defaultValue={JSON.stringify({ abroad: { ...DEFAULT_PLACE_RULES.abroad, ...(withoutRetiredKinds(data.gst.placeRules?.abroad) ?? {}) }, india: { ...DEFAULT_PLACE_RULES.india, ...(withoutRetiredKinds(data.gst.placeRules?.india) ?? {}) } }, null, 2)} rows={10} className="font-mono" hint="Per kind of charge, for customers abroad and in India: SUPPLIER (Kerala), CUSTOMER (customer’s location), CARRIER, GOODS (delivery address), PURE_AGENT or NONE." />
                <Textarea name="gstSacByKind" label="SAC / HSN code by kind of charge (JSON)" defaultValue={JSON.stringify({ ...DEFAULT_SAC_BY_KIND, ...(withoutRetiredKinds(data.gst.sacByKind) ?? {}) }, null, 2)} rows={10} className="font-mono" hint="The tax adviser’s codes are filled in. Enter the hamper HSN (highest-rate item) for GOODS. PURE_AGENT and DISCOUNT carry no code." />
                <input type="hidden" name="gstSacByCode" value={JSON.stringify(data.gst.sacByCode)} />
                <Textarea name="gstRateByCode" label="GST rate (%) by line type (JSON)" defaultValue={JSON.stringify(data.gst.rateByCode, null, 2)} rows={6} className="font-mono" hint="Only lines that differ from the default rate, for example { &quot;PRODUCT&quot;: 0 }." />
              </div>
            </div>
          </Card>
          <Card>
            <h2 className="mb-4 font-bold">Website enquiry e-mails</h2>
            <div className="space-y-4">
              <Input
                name="enquiryAlertEmails"
                label="Team alert recipients"
                hint="Comma-separated. Each new shipping quote request and contact message is e-mailed here (reply goes to the customer), as are exchange-rate updates held for review."
                defaultValue={data.enquiryAlertEmails.join(', ')}
              />
              <Checkbox
                name="enquiryAcknowledgements"
                defaultChecked={data.enquiryAcknowledgements}
                label="E-mail an acknowledgement with the reference number to the person who sent the enquiry"
              />
            </div>
          </Card>
          <Card>
            <h2 className="mb-4 font-bold">Currencies</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <Input name="supportedCurrencies" label="Supported currencies" defaultValue={data.supportedCurrencies.join(', ')} />
            </div>
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer font-semibold">Country code reference (for the JSON sections below)</summary>
              <p className="mt-2 text-muted">{COUNTRIES.map((c) => `${c.code} = ${c.name}`).join(' · ')}</p>
            </details>
          </Card>
          <Card>
            <h2 className="mb-1 font-bold">Shipping providers</h2>
            <p className="mb-4 text-sm text-charcoal-600">Switch a provider off to stop using it everywhere: the shipping calculator, Plans &amp; Pricing, quote estimates and the shipment carrier list. Its rate data is kept, so switching it back on restores it. Each provider can also have its own shipping handling fee %, used in the calculator, Plans &amp; Pricing, shipping estimates and quotations. The forwarding &amp; consolidation fee is the same for every provider: set it once above. Save to apply.</p>
            <div className="space-y-3">
              {data.carriers.map((c) => (
                <div key={c.code} className="grid items-end gap-3 md:grid-cols-2">
                  <Checkbox name={`carrierEnabled:${c.code}`} defaultChecked={c.enabled} label={`${c.name} (${c.code})`} />
                  <Input
                    name={`carrierHandlingPct:${c.code}`}
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    label={`Shipping handling fee for ${c.name} (% of carrier cost)`}
                    hint={`Leave blank to use the platform-wide ${data.shippingHandlingFeePct}% (minimum ₹${data.shippingHandlingFeeMinInr / 100} always applies).`}
                    defaultValue={c.shippingHandlingFeePct === undefined ? '' : String(c.shippingHandlingFeePct)}
                  />
                </div>
              ))}
            </div>
          </Card>
          {JSON_FIELDS.map(([k, label]) => (
            <Card key={k}>
              <Textarea
                name={k}
                label={label}
                hint={k === 'carriers' ? CARRIER_HINT : k === 'customsDuty' ? DUTY_HINT : undefined}
                defaultValue={JSON.stringify(data[k], null, 2)}
                rows={k === 'carriers' || k === 'customsDuty' ? 16 : 6}
                className="font-mono"
              />
            </Card>
          ))}
          {editable && <Button type="submit">{t('common.save')}</Button>}
        </fieldset>
      </form>
    </RequirePermission>
  );
}
