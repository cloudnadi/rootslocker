'use client';

import { DEFAULT_OFFER_LINE_CODES, OFFER_LINE_CODES, welcomeOfferSettings, type PlatformConfig, type WelcomeOfferSettings, type WelcomeCampaignStatus } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, PageHeader, Select, Stat, Td } from '@/components/ui';
import { date, inr } from '@/lib/format';

const LINE_LABELS: Record<(typeof OFFER_LINE_CODES)[number], string> = {
  SERVICE_FEE: 'Service fee', HANDLING: 'Handling', PACKAGING: 'Packaging', STORAGE: 'Storage', OTHER: 'Other charges',
  INTERNATIONAL_SHIPPING: 'International shipping (carrier)', DOMESTIC_SHIPPING: 'Domestic shipping', PRODUCT: 'Product price',
};

const STATUS: Record<WelcomeCampaignStatus, string> = {
  ACTIVE: 'Reminders running', STARTED: 'Placed a request', OPTED_OUT: 'Opted out', COMPLETED: 'All reminders sent', EXPIRED: 'Code expired',
};

interface Row {
  userId: string;
  name?: string;
  email?: string;
  phone?: string;
  status: WelcomeCampaignStatus;
  source: 'SIGNUP' | 'EXISTING';
  code?: string;
  codeStatus?: 'AVAILABLE' | 'RESERVED' | 'REDEEMED';
  expiresAt?: string;
  remindersSent: number;
  lastSentAt?: string;
  lastChannels?: string[];
  whatsappUrl?: string;
}

interface Overview {
  settings: WelcomeOfferSettings;
  offerText: string;
  usage?: { reserved: number; redeemed: number; reservedDiscountInr: number; redeemedDiscountInr: number };
  codes: { issued: number; used: number; awaitingPayment: number };
  counts: Record<WelcomeCampaignStatus, number>;
  campaigns: Row[];
}

interface Preview {
  dryRun: boolean;
  count?: number;
  customers?: { userId: string; name: string; email: string; signedUpAt: string }[];
  started?: number;
  failed?: number;
  remaining?: number;
}

/** Discount, charges, validity, reminder days and audience. Saved in the platform configuration. */
function Settings({ config, onSaved }: { config: PlatformConfig; onSaved: () => void }) {
  const { can } = useAdmin();
  const s = welcomeOfferSettings(config);
  const [type, setType] = useState(s.benefit.type);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const disabled = !can('config:write');

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const paise = (k: string) => Math.round(Number(f.get(k)) * 100);
    const max = String(f.get('maxDiscount') ?? '').trim();
    const welcomeOffer: WelcomeOfferSettings = {
      enabled: f.get('enabled') === 'on',
      benefit: type === 'PERCENT' ? { type, percent: Number(f.get('percent')), ...(max ? { maxDiscountInr: paise('maxDiscount') } : {}) } : { type, amountInr: paise('amount') },
      eligibleLineCodes: OFFER_LINE_CODES.filter((c) => f.get(`line:${c}`) === 'on'),
      validDays: Number(f.get('validDays')),
      nudgeDays: String(f.get('nudgeDays')).split(/[\s,]+/).filter(Boolean).map(Number),
      audience: f.get('audience') === 'MARKETING_OPT_IN' ? 'MARKETING_OPT_IN' : 'ALL',
    };
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: config.version, welcomeOffer } });
      setMsg({ tone: 'success', text: 'Saved. The discount changes for every unused welcome code from the next daily run (09:00 IST) or the next send; codes keep their expiry dates.' });
      onSaved();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">Settings</h2>
      <form onSubmit={save} className="mt-4 space-y-5" data-testid="welcome-settings">
        <Checkbox name="enabled" defaultChecked={s.enabled} disabled={disabled} label="Send the welcome offer to customers who have not placed a request or order yet" />
        <p className="-mt-3 text-xs text-charcoal-600">Switching it off stops new reminders. Codes already sent keep working until they expire.</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Select name="type" label="Discount" value={type} onChange={(e) => setType(e.target.value as 'PERCENT' | 'FIXED')} disabled={disabled}>
            <option value="PERCENT">Percentage off</option>
            <option value="FIXED">Fixed amount off</option>
          </Select>
          {type === 'PERCENT' ? (
            <>
              <Input name="percent" label="Percentage off (%)" type="number" min={1} max={100} step={1} required defaultValue={s.benefit.type === 'PERCENT' ? s.benefit.percent : 25} disabled={disabled} />
              <Input name="maxDiscount" label="Up to (₹)" type="number" min={0} step={1} optional defaultValue={s.benefit.type === 'PERCENT' && s.benefit.maxDiscountInr !== undefined ? String(s.benefit.maxDiscountInr / 100) : ''} disabled={disabled} hint="Leave empty for no maximum." />
            </>
          ) : (
            <Input name="amount" label="Amount off (₹)" type="number" min={1} step={1} required defaultValue={s.benefit.type === 'FIXED' ? String(s.benefit.amountInr / 100) : '300'} disabled={disabled} hint="Never more than the charges it applies to." />
          )}
          <Input name="validDays" label="Code works for (days)" type="number" min={1} max={365} step={1} required defaultValue={s.validDays} disabled={disabled} hint="From the first reminder, to the end of that day in India." />
          <Input name="nudgeDays" label="Reminder days after sign-up" required defaultValue={s.nudgeDays.join(', ')} disabled={disabled} hint="Up to 5, e.g. 2, 7, 14. The first one carries the code." />
          <Select name="audience" label="Who gets it" defaultValue={s.audience} disabled={disabled}>
            <option value="ALL">Every customer with email notifications on</option>
            <option value="MARKETING_OPT_IN">Only customers who ticked offers and news</option>
          </Select>
        </div>
        <fieldset className="rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold">Charges the discount applies to</legend>
          <div className="grid gap-2 md:grid-cols-2">
            {OFFER_LINE_CODES.map((c) => <Checkbox key={c} name={`line:${c}`} defaultChecked={s.eligibleLineCodes.includes(c)} disabled={disabled} label={LINE_LABELS[c]} />)}
          </div>
          <p className="mt-2 text-xs text-charcoal-600">RootsLocker&apos;s own fees by default ({DEFAULT_OFFER_LINE_CODES.map((c) => LINE_LABELS[c].toLowerCase()).join(', ')}). The discount is a line on the GST invoice and lowers the taxable value of these charges.</p>
        </fieldset>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {!disabled && <Button type="submit" loading={busy}>Save settings</Button>}
      </form>
    </Card>
  );
}

/** Customers who signed up earlier and have not ordered: count them, then send the first reminder to them now. */
function ExistingCustomers({ enabled, onSent }: { enabled: boolean; onSent: () => void }) {
  const { can } = useAdmin();
  const [preview, setPreview] = useState<Preview>();
  const [result, setResult] = useState<Preview>();
  const [busy, setBusy] = useState<'check' | 'send'>();
  const [error, setError] = useState<string>();

  async function run(dryRun: boolean) {
    setBusy(dryRun ? 'check' : 'send');
    setError(undefined);
    try {
      const r = await adminApi<Preview>('/admin/welcome-offer/existing', { method: 'POST', body: { dryRun } });
      if (dryRun) setPreview(r);
      else {
        setResult(r);
        setPreview(undefined);
        onSent();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">Customers who signed up earlier</h2>
      <p className="mt-1 text-sm text-charcoal-700">New customers get the offer automatically. For customers who signed up before, check who has not placed a request or order yet, then send them the first reminder now. The rest follow at the same gaps.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => run(true)} loading={busy === 'check'}>Check who would get it</Button>
        {preview && (preview.count ?? 0) > 0 && can('offers:manage') && (
          <Button onClick={() => run(false)} loading={busy === 'send'} disabled={!enabled}>Send to {preview.count} customer{preview.count === 1 ? '' : 's'} now</Button>
        )}
      </div>
      {!enabled && preview && <p className="mt-2 text-xs text-charcoal-600">Switch the welcome offer on in the settings above to send it.</p>}
      {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
      {result && (
        <div className="mt-3"><Alert tone={result.failed ? 'warning' : 'success'}>
          Sent to {result.started} customer{result.started === 1 ? '' : 's'}.{result.failed ? ` ${result.failed} failed (see the logs).` : ''}{result.remaining ? ` ${result.remaining} more waiting: press Check and Send again.` : ''}
        </Alert></div>
      )}
      {preview && (
        preview.count === 0 ? <p className="mt-3 text-sm text-charcoal-600">Nobody to send to: every earlier customer has ordered, already has the offer, or has email turned off.</p> : (
          <div className="mt-4"><DataTable head={['Customer', 'Email', 'Signed up']}>
            {preview.customers!.map((c) => <tr key={c.userId}><Td><AdminLink href={`/admin/customers/view/?id=${c.userId}`}>{c.name}</AdminLink></Td><Td>{c.email}</Td><Td>{date(c.signedUpAt)}</Td></tr>)}
          </DataTable></div>
        )
      )}
    </Card>
  );
}

function Results({ data }: { data: Overview }) {
  return (
    <Card>
      <h2 className="font-bold">Results</h2>
      <p className="mt-1 text-sm text-charcoal-700">Offer: {data.offerText} on the first order, single-use code per customer.</p>
      <div className="mt-4 grid gap-4 md:grid-cols-4">
        <Stat label="Codes sent" value={data.codes.issued} />
        <Stat label="Used on a paid order" value={data.codes.used} sub={data.usage ? `${inr(data.usage.redeemedDiscountInr)} discount given` : undefined} />
        <Stat label="On an unpaid order" value={data.codes.awaitingPayment} />
        <Stat label="Placed a request" value={data.counts.STARTED ?? 0} sub={`${data.counts.ACTIVE ?? 0} still getting reminders · ${data.counts.OPTED_OUT ?? 0} opted out`} />
      </div>
    </Card>
  );
}

/** Every customer in the series. The WhatsApp button opens a chat with the welcome message and code filled in. */
function CustomerList({ rows }: { rows: Row[] }) {
  if (!rows.length) return <Card><h2 className="font-bold">Customers</h2><p className="mt-2 text-sm text-charcoal-600">No customer has been sent the welcome offer yet.</p></Card>;
  return (
    <Card>
      <h2 className="font-bold">Customers</h2>
      <p className="mt-1 text-sm text-charcoal-700">Emails go automatically. To add a personal touch on WhatsApp, press WhatsApp: it opens a chat with the customer&apos;s message and code filled in, ready for you to send.</p>
      <div className="mt-4"><DataTable head={['Customer', 'Status', 'Code', 'Reminders', 'WhatsApp']}>
        {rows.map((r) => (
          <tr key={r.userId}>
            <Td><AdminLink href={`/admin/customers/view/?id=${r.userId}`}>{r.name ?? r.userId}</AdminLink><div className="text-xs text-charcoal-600">{r.email}{r.source === 'EXISTING' ? ' · earlier customer' : ''}</div></Td>
            <Td><Badge tone={r.status === 'STARTED' ? 'green' : r.status === 'ACTIVE' ? 'blue' : 'neutral'}>{STATUS[r.status]}</Badge></Td>
            <Td>{r.code ? <><span className="font-mono">{r.code}</span><div className="text-xs text-charcoal-600">{r.codeStatus === 'REDEEMED' ? 'Used' : r.codeStatus === 'RESERVED' ? 'On an unpaid order' : `Until ${date(r.expiresAt)}`}</div></> : '—'}</Td>
            <Td>{r.remindersSent}{r.lastSentAt ? <div className="text-xs text-charcoal-600">Last {date(r.lastSentAt)}{r.lastChannels?.length ? ` · ${r.lastChannels.filter((c) => c !== 'IN_APP').join(', ').toLowerCase() || 'in app'}` : ''}</div> : null}</Td>
            <Td>{r.whatsappUrl ? <a className="text-sm font-semibold text-navy-800 underline" href={r.whatsappUrl} target="_blank" rel="noopener noreferrer">WhatsApp</a> : <span className="text-xs text-charcoal-600">{r.phone ? '—' : 'No phone'}</span>}</Td>
          </tr>
        ))}
      </DataTable></div>
    </Card>
  );
}

export default function AdminWelcomeOffer() {
  const config = useAdminApi<PlatformConfig>('/admin/config');
  const overview = useAdminApi<Overview>('/admin/welcome-offer');
  const reload = () => { config.reload(); overview.reload(); };
  return (
    <RequirePermission permission="offers:read">
      <PageHeader title="Welcome offer" intro="A personal single-use code for the first order, sent to customers who signed up but have not placed a shopping request, shipping request or order yet. Reminders stop as soon as they place one." />
      <div className="space-y-6">
        {!config.data && config.loading ? <Loading /> : !config.data ? <ErrorState error={config.error} onRetry={config.reload} /> : <Settings config={config.data} onSaved={reload} />}
        {!overview.data && overview.loading ? <Loading /> : !overview.data ? <ErrorState error={overview.error} onRetry={overview.reload} /> : (
          <>
            <Results data={overview.data} />
            <ExistingCustomers enabled={overview.data.settings.enabled} onSent={overview.reload} />
            <CustomerList rows={overview.data.campaigns} />
          </>
        )}
      </div>
    </RequirePermission>
  );
}
