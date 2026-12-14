'use client';

import type { PromoCampaign } from '@rootslocker/shared';
import { useState, type FormEvent } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Td } from '@/components/ui';
import { date } from '@/lib/format';

const TONE = { DRAFT: 'neutral', SENDING: 'accent', PARTIAL: 'accent', SENT: 'green' } as const;

function NewCampaign({ onCreated }: { onCreated: () => void }) {
  const [countries, setCountries] = useState('');
  const list = countries.split(',').map((c) => c.trim().toUpperCase()).filter((c) => c.length === 2);
  const audience = useAdminApi<{ audience: number }>(`/admin/promotions/audience?countries=${list.join(',')}`);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      await adminApi('/admin/promotions', {
        body: {
          name: f.get('name'),
          templateName: f.get('templateName'),
          languageCode: f.get('languageCode') || 'en',
          params: String(f.get('params') ?? '').split('\n').map((p) => p.trim()).filter(Boolean),
          countries: list,
        },
      });
      e.currentTarget.reset();
      setCountries('');
      onCreated();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-1 text-lg font-bold">New promotion</h2>
      <p className="mb-4 text-sm text-earth-slate">
        Create the <strong>Marketing</strong> template in Meta Business Manager first and wait for approval, then enter its exact name here. Only customers who opted in to WhatsApp and promotions receive it.
      </p>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Input name="name" label="Campaign name (internal)" required maxLength={120} />
        <Input name="templateName" label="Approved template name" hint="e.g. diwali_offer" required pattern="[a-z0-9_]+" />
        <Input name="languageCode" label="Template language" defaultValue="en" required />
        <Input label="Only these countries" hint="Two-letter codes, comma separated. Leave empty for everyone." value={countries} onChange={(e) => setCountries(e.target.value)} optional />
        <div className="sm:col-span-2">
          <label className="mb-1 block text-sm font-semibold" htmlFor="params">Template parameters, one per line <span className="font-normal text-earth-slate">(optional)</span></label>
          <textarea id="params" name="params" rows={3} className="w-full rounded-lg border border-earth-sand p-2 text-sm" placeholder={'Hi {{name}}\n10% off shipping this week'} />
        </div>
        <p className="text-sm sm:col-span-2" role="status">
          {audience.loading ? 'Counting audience…' : <>This would reach <strong>{audience.data?.audience ?? 0}</strong> customers.</>}
        </p>
        {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
        <div className="sm:col-span-2"><Button type="submit" loading={busy}>Save as draft</Button></div>
      </form>
    </Card>
  );
}

function CampaignRow({ c, reload }: { c: PromoCampaign; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();

  async function send() {
    if (!window.confirm(`Send "${c.name}" now to every opted-in customer who has not received it yet? This cannot be undone.`)) return;
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await adminApi<{ attempted: number; remaining: number }>(`/admin/promotions/${c.id}/send`, { method: 'POST' });
      setMsg({ tone: 'success', text: `Sent to ${r.attempted} customers.${r.remaining ? ` ${r.remaining} more are waiting: press Send again.` : ''}` });
      reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <Td label="Campaign">{c.name}<div className="text-xs text-earth-slate">{c.templateName} · {c.languageCode}{c.countries.length ? ` · ${c.countries.join(', ')}` : ''}</div></Td>
      <Td label="Status"><Badge tone={TONE[c.status]}>{c.status}</Badge></Td>
      <Td label="Delivered">{c.delivered.length}</Td>
      <Td label="Rejected">{c.failed.length}{c.failed[0] && <div className="text-xs text-earth-slate">{c.failed[0].reason}</div>}</Td>
      <Td label="Last sent">{date(c.lastSentAt, true) || '—'}</Td>
      <Td>
        {c.status !== 'SENT' && <Button variant="secondary" onClick={send} loading={busy}>{c.status === 'PARTIAL' ? 'Send next batch' : 'Send'}</Button>}
        {msg && <div className="mt-2"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      </Td>
    </tr>
  );
}

export default function AdminPromotions() {
  const { data, error, loading, reload } = useAdminApi<{ items: PromoCampaign[] }>('/admin/promotions');
  return (
    <RequirePermission permission="promotions:manage">
      <PageHeader title="WhatsApp promotions" intro="Send an approved marketing template to customers who opted in. Customers who reply STOP are removed automatically." />
      <div className="space-y-6">
        <NewCampaign onCreated={reload} />
        <Card>
          <h2 className="mb-4 text-lg font-bold">Campaigns</h2>
          {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title="No promotions yet" /> : (
            <DataTable head={['Campaign', 'Status', 'Delivered', 'Rejected', 'Last sent', '']}>
              {data.items.map((c) => <CampaignRow key={c.id} c={c} reload={reload} />)}
            </DataTable>
          )}
        </Card>
      </div>
    </RequirePermission>
  );
}
