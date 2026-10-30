'use client';

import { COUNTRIES, type PlatformConfig } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { CountryChecklist } from '@/components/admin/CountryChecklist';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, ErrorState, Input, Loading, PageHeader, Textarea } from '@/components/ui';
import { t } from '@/i18n';

type Config = PlatformConfig & { warnings: string[] };

const MONEY_FIELDS: [keyof PlatformConfig, string][] = [
  ['minimumServiceFeeInr', 'Personal Shopper minimum fee per order (₹)'],
  ['packagingFeeInr', 'Forwarding & consolidation fee per outbound shipment (₹)'],
  ['handlingFeeInr', 'Receiving fee per item (₹, 0 = included in consolidation)'],
  ['repackFeeInr', 'Special repacking fee (₹)'],
  ['shippingHandlingFeeMinInr', 'Shipping handling fee minimum (₹)'],
  ['conciergeFeeFromInr', 'Local Sourcing & Concierge from (₹ per request)'],
  ['giftPackagingFromInr', 'Premium packaging / gift preparation from (₹)'],
  ['storageFeePerDayInr', 'Storage fee per item per day (₹)'],
  ['minimumShipmentValueInr', 'Minimum shipment value (₹)'],
  ['giftLocalDeliveryFeeInr', 'Gift hamper delivery within India (₹)'],
];
const NUMBER_FIELDS: [keyof PlatformConfig, string][] = [
  ['personalShoppingFeePct', 'Personal Shopper fee (% of product value)'],
  ['shippingHandlingFeePct', 'Shipping handling fee (% of carrier cost)'],
  ['freeStorageDays', 'Free storage days'],
  ['storageReminderDaysBefore', 'Storage reminder (days before deadline)'],
  ['quotationValidityDays', 'Quotation validity (days)'],
  ['giftMinLeadDays', 'Gift hampers: minimum days before delivery'],
  ['giftMessageMaxLength', 'Gift message max length (characters)'],
];
/** Structured sections edited as JSON (validated server-side by strict schemas). */
const JSON_FIELDS: [keyof PlatformConfig, string][] = [
  ['exchangeRates', 'Exchange rates (INR per 1 unit)'],
  ['carriers', 'Carriers, service levels & rate cards (INR paise)'],
  ['countryRestrictions', 'Country restrictions (country → blocked restriction flags)'],
  ['serviceAvailability', 'Website service availability (AVAILABLE · ENQUIRE · COMING_SOON · DISABLED)'],
  ['notificationTemplates', 'Notification template overrides'],
  ['business', 'Business & legal details (shown on legal pages; grievance officer is required in India)'],
  ['warehouse', 'India warehouse address'],
  ['giftLocalDeliveryDays', 'Gift delivery within India: typical days { min, max }'],
];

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
      body.fxAutoUpdate = {
        enabled: f.get('fxEnabled') === 'on',
        marginPct: Number(f.get('fxMarginPct')),
        maxDailyChangePct: Number(f.get('fxMaxChangePct')),
      };
      body.enquiryAcknowledgements = f.get('enquiryAcknowledgements') === 'on';
      body.enquiryAlertEmails = String(f.get('enquiryAlertEmails')).split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
      body.supportedCountries = f.getAll('supportedCountries').map((s) => String(s).toUpperCase());
      body.supportedCurrencies = String(f.get('supportedCurrencies')).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
      for (const [k, label] of JSON_FIELDS) {
        try {
          body[k] = JSON.parse(String(f.get(k)));
        } catch {
          throw new Error(`${label}: invalid JSON`);
        }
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
            <h2 className="mb-4 font-bold">Markets</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <CountryChecklist name="supportedCountries" label="Supported destination countries (these are the shipping calculator's destinations)" defaultValue={data.supportedCountries} />
              </div>
              <Input name="supportedCurrencies" label="Supported currencies" defaultValue={data.supportedCurrencies.join(', ')} />
            </div>
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer font-semibold">Country code reference (for the JSON sections below)</summary>
              <p className="mt-2 text-muted">{COUNTRIES.map((c) => `${c.code} = ${c.name}`).join(' · ')}</p>
            </details>
          </Card>
          {JSON_FIELDS.map(([k, label]) => (
            <Card key={k}>
              <Textarea
                name={k}
                label={label}
                hint={k === 'carriers' ? CARRIER_HINT : undefined}
                defaultValue={JSON.stringify(data[k], null, 2)}
                rows={k === 'carriers' ? 16 : 6}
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
