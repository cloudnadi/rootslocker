'use client';

import { newYearOfferSettings, type NewYearOfferSettings, type OfferUsage, type PlatformConfig } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, PageHeader, Stat, Td } from '@/components/ui';
import { date, inr } from '@/lib/format';

interface Overview {
  settings: NewYearOfferSettings;
  usage: { shopping: OfferUsage; handling: OfferUsage };
  sentCount: number;
  customers: { userId: string; name?: string; email?: string; status: 'SENDING' | 'SENT'; sentAt?: string; unsubscribed: boolean; whatsappUrl?: string }[];
}

interface Preview {
  count: number;
  everyone: boolean;
  notAgreed: number;
  optedOut: number;
  alreadySent: number;
  /** Why it can't be sent now. */
  blocker?: string;
  customers: { userId: string; name: string; email: string }[];
}

const customers = (n: number) => `${n} customer${n === 1 ? '' : 's'}`;

/** On/off, days and percentages. Saved in the platform configuration. */
function Settings({ config, onSaved }: { config: PlatformConfig; onSaved: () => void }) {
  const { can } = useAdmin();
  const s = newYearOfferSettings(config);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const disabled = !can('config:write');

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newYearOffer: NewYearOfferSettings = {
      enabled: f.get('enabled') === 'on',
      startsOn: String(f.get('startsOn')),
      endsOn: String(f.get('endsOn')),
      serviceFeePercent: Number(f.get('serviceFeePercent')),
      handlingPercent: Number(f.get('handlingPercent')),
    };
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: config.version, newYearOffer } });
      setMsg({ tone: 'success', text: 'Saved. It applies to quotations approved from now on.' });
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
      <form onSubmit={save} className="mt-4 space-y-5" data-testid="new-year-settings">
        <Checkbox name="enabled" defaultChecked={s.enabled} disabled={disabled} label="Give the New Year offer on shopping requests made during these days" />
        <p className="-mt-3 text-xs text-charcoal-600">Keep it on after the last day, until those requests have been paid and shipped. Switching it off stops the discount on orders not yet placed.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <Input name="startsOn" label="First day" type="date" required defaultValue={s.startsOn} disabled={disabled} hint="From 00:00 IST." />
          <Input name="endsOn" label="Last day" type="date" required defaultValue={s.endsOn} disabled={disabled} hint="Until 23:59 IST." />
          <Input name="serviceFeePercent" label="Off the Personal Shopper fee (%)" type="number" min={1} max={100} step={1} required defaultValue={s.serviceFeePercent} disabled={disabled} hint="100 makes it free." />
          <Input name="handlingPercent" label="Off the shipping handling fee (%)" type="number" min={1} max={100} step={1} required defaultValue={s.handlingPercent} disabled={disabled} hint="Our handling fee only, not the carrier charge." />
        </div>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {!disabled && <Button type="submit" loading={busy}>Save settings</Button>}
      </form>
    </Card>
  );
}

/** Test it, see who would get it, then send it. Each customer gets it once. */
function SendEmail({ onSent }: { onSent: () => void }) {
  const { can } = useAdmin();
  const [preview, setPreview] = useState<Preview>();
  const [everyone, setEveryone] = useState(false);
  const [busy, setBusy] = useState<'test' | 'check' | 'send'>();
  const [msg, setMsg] = useState<{ tone: 'success' | 'warning' | 'error'; text: string }>();

  async function run(what: 'test' | 'check' | 'send') {
    setBusy(what);
    setMsg(undefined);
    try {
      if (what === 'test') {
        const r = await adminApi<{ sentTo: string }>('/admin/new-year-offer/test', { method: 'POST', body: {} });
        setMsg({ tone: 'success', text: `Test sent to ${r.sentTo}.` });
      } else if (what === 'check') {
        setPreview(await adminApi<Preview>('/admin/new-year-offer/send', { method: 'POST', body: { dryRun: true, everyone } }));
      } else {
        const r = await adminApi<{ sent: number; failed: number; remaining: number }>('/admin/new-year-offer/send', { method: 'POST', body: { dryRun: false, everyone } });
        setPreview(undefined);
        setMsg({ tone: r.failed ? 'warning' : 'success', text: `Sent to ${customers(r.sent)}.${r.failed ? ` ${r.failed} failed: press Check and Send to try them again.` : ''}${r.remaining ? ` ${r.remaining} more waiting: press Check and Send again.` : ''}` });
        onSent();
      }
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">Send the email</h2>
      <p className="mt-1 text-sm text-charcoal-700">Goes to customers with news and festival offers switched on. Each customer gets it once, however often you press Send.</p>
      {can('offers:manage') && (
        <div className="mt-4">
          <Checkbox name="everyone" checked={everyone} disabled={!!busy} onChange={(e) => { setEveryone(e.target.checked); setPreview(undefined); }} label="Send to everyone, including customers who have not switched news and offers on" />
          <p className="mt-1 text-xs text-charcoal-600">For this send only. Customers who unsubscribed, switched offers off or turned email off are always left out.</p>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        {can('offers:manage') && <Button variant="secondary" onClick={() => run('test')} loading={busy === 'test'} disabled={!!busy}>Send a test to me</Button>}
        {can('offers:manage') && <Button variant="secondary" onClick={() => run('check')} loading={busy === 'check'} disabled={!!busy}>Check who would get it</Button>}
        {preview && preview.count > 0 && can('offers:manage') && (
          <Button onClick={() => run('send')} loading={busy === 'send'} disabled={!!busy || !!preview.blocker}>Send to {customers(preview.count)} now</Button>
        )}
      </div>
      {msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {preview && (
        <div className="mt-4 space-y-3">
          {preview.blocker && <Alert tone="warning">{preview.blocker}</Alert>}
          <p className="text-sm text-charcoal-700">
            {preview.count === 0 ? 'Nobody is waiting for it.' : `${customers(preview.count)} would get it.`} {customers(preview.alreadySent)} already had it. {customers(preview.notAgreed)} {preview.everyone ? 'included who have' : 'not included: they have'} not switched news and offers on. {customers(preview.optedOut)} left out: they switched offers off.
          </p>
          {preview.count > 0 && (
            <DataTable head={['Customer', 'Email']}>
              {preview.customers.map((c) => <tr key={c.userId}><Td><AdminLink href={`/admin/customers/view/?id=${c.userId}`}>{c.name}</AdminLink></Td><Td>{c.email}</Td></tr>)}
            </DataTable>
          )}
        </div>
      )}
    </Card>
  );
}

function Results({ data }: { data: Overview }) {
  const use = (u: OfferUsage) => `${inr(u.redeemedDiscountInr)} given · ${u.reserved} awaiting payment`;
  return (
    <Card>
      <h2 className="font-bold">Results</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <Stat label="Emails sent" value={data.sentCount} />
        <Stat label="Personal Shopper fee: paid orders" value={data.usage.shopping.redeemed} sub={use(data.usage.shopping)} />
        <Stat label="Shipping handling fee: paid orders" value={data.usage.handling.redeemed} sub={use(data.usage.handling)} />
      </div>
      {data.customers.length > 0 && (
        <div className="mt-6"><DataTable head={['Customer', 'Email sent', 'WhatsApp']}>
          {data.customers.map((c) => (
            <tr key={c.userId}>
              <Td><AdminLink href={`/admin/customers/view/?id=${c.userId}`}>{c.name ?? c.userId}</AdminLink><div className="text-xs text-charcoal-600">{c.email}{c.unsubscribed ? ' · unsubscribed' : ''}</div></Td>
              <Td>{c.sentAt ? date(c.sentAt) : 'Not confirmed'}</Td>
              <Td>{c.whatsappUrl ? <a className="text-sm font-semibold text-navy-800 underline" href={c.whatsappUrl} target="_blank" rel="noopener noreferrer">WhatsApp</a> : '—'}</Td>
            </tr>
          ))}
        </DataTable></div>
      )}
    </Card>
  );
}

export default function AdminNewYearOffer() {
  const config = useAdminApi<PlatformConfig>('/admin/config');
  const overview = useAdminApi<Overview>('/admin/new-year-offer');
  const reload = () => { config.reload(); overview.reload(); };
  return (
    <RequirePermission permission="offers:read">
      <PageHeader title="New Year offer" intro="Shopping requests made during the offer get free personal shopping and money off the shipping handling fee. The discounts apply by themselves: customers do not need a code." />
      <div className="space-y-6">
        {!config.data && config.loading ? <Loading /> : !config.data ? <ErrorState error={config.error} onRetry={config.reload} /> : <Settings config={config.data} onSaved={reload} />}
        <SendEmail onSent={overview.reload} />
        {!overview.data && overview.loading ? <Loading /> : !overview.data ? <ErrorState error={overview.error} onRetry={overview.reload} /> : <Results data={overview.data} />}
      </div>
    </RequirePermission>
  );
}
