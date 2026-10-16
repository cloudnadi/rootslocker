'use client';

import type { PlatformConfig } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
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
  'Each zone uses EITHER weight steps — "steps": [{ "upToKg": 0.5, "amountInr": 300000 }, { "upToKg": 1, "amountInr": 380000 }, …] (price for weights up to that step; nothing is priced above the last step) — OR "baseInr" + "perKgInr". Amounts in paise (₹1 = 100). Optional per carrier: "weightStepKg" (default 0.5). INDIA_POST = economy; DHL, FEDEX, UPS = express.';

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
      body.enquiryAcknowledgements = f.get('enquiryAcknowledgements') === 'on';
      body.enquiryAlertEmails = String(f.get('enquiryAlertEmails')).split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
      body.supportedCountries = String(f.get('supportedCountries')).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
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
            <h2 className="mb-4 font-bold">Website enquiry e-mails</h2>
            <div className="space-y-4">
              <Input
                name="enquiryAlertEmails"
                label="Team alert recipients"
                hint="Comma-separated. Each new shipping quote request and contact message is e-mailed here (reply goes to the customer)."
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
              <Input name="supportedCountries" label="Supported destination countries" defaultValue={data.supportedCountries.join(', ')} />
              <Input name="supportedCurrencies" label="Supported currencies" defaultValue={data.supportedCurrencies.join(', ')} />
            </div>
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
