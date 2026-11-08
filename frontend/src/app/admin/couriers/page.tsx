'use client';

import { type CourierConfig, type PlatformConfig } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, ErrorState, Input, Loading, PageHeader } from '@/components/ui';
import { t } from '@/i18n';

type Config = PlatformConfig & { warnings: string[] };

const slug = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);

/** Courier master data: the list customers choose from when they register an expected package. */
function Editor({ config, onSaved }: { config: Config; onSaved: () => void }) {
  const { can } = useAdmin();
  const editable = can('config:write');
  // `existing` marks rows already saved: their code is fixed because items refer to it.
  const [rows, setRows] = useState<(CourierConfig & { existing?: boolean })[]>(config.couriers.map((c) => ({ ...c, existing: true })));
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const patch = (i: number, p: Partial<CourierConfig & { existing?: boolean }>) => setRows((r) => r.map((c, n) => (n === i ? { ...c, ...p } : c)));
  const move = (i: number, by: -1 | 1) => setRows((r) => {
    const j = i + by;
    if (j < 0 || j >= r.length) return r;
    const next = [...r];
    [next[i], next[j]] = [next[j]!, next[i]!];
    return next;
  });

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      const couriers = rows.map((c) => ({ code: c.code, name: c.name.trim(), enabled: c.enabled, ...(c.trackingUrl?.trim() ? { trackingUrl: c.trackingUrl.trim() } : {}) }));
      await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: config.version, couriers } });
      setMsg({ tone: 'success', text: 'Couriers saved. The change is recorded in the audit log.' });
      onSaved();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4" key={config.version}>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <fieldset disabled={!editable || busy} className="space-y-4">
        <ul className="space-y-4" data-testid="courier-list">
          {rows.map((c, i) => (
            <li key={i}>
              <Card>
                <div className="grid gap-4 md:grid-cols-[1fr_1fr_2fr]">
                  <Input label="Name shown to customers" value={c.name} maxLength={60} required onChange={(e) => patch(i, { name: e.target.value, ...(c.existing ? {} : { code: slug(e.target.value) }) })} />
                  <Input label="Code" value={c.code} maxLength={30} required pattern="[A-Z0-9_]{2,30}" title="2-30 capital letters, digits or underscores" hint={c.existing ? 'Fixed once saved: items keep this code.' : 'Capital letters, digits and underscores.'} readOnly={c.existing} onChange={(e) => patch(i, { code: e.target.value.toUpperCase() })} />
                  <Input label="Tracking page (optional)" value={c.trackingUrl ?? ''} placeholder="https://example.com/track/{{tracking}}" hint="Use {{tracking}} where the tracking number goes. Leave empty if there is no tracking page." onChange={(e) => patch(i, { trackingUrl: e.target.value })} />
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <Checkbox label="Offered to customers" checked={c.enabled} onChange={(e) => patch(i, { enabled: e.target.checked })} />
                  <div className="flex gap-2">
                    <Button type="button" variant="secondary" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${c.name || 'courier'} up`}>Up</Button>
                    <Button type="button" variant="secondary" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={`Move ${c.name || 'courier'} down`}>Down</Button>
                    <Button type="button" variant="danger" onClick={() => setRows((r) => r.filter((_, n) => n !== i))} disabled={rows.length === 1} aria-label={`Remove ${c.name || 'courier'}`}>Remove</Button>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" onClick={() => setRows((r) => [...r, { code: '', name: '', enabled: true }])}>+ Add courier</Button>
          {editable && <Button type="submit" loading={busy}>{t('common.save')}</Button>}
        </div>
      </fieldset>
    </form>
  );
}

export default function AdminCouriers() {
  const { data, error, loading, reload } = useAdminApi<Config>('/admin/config');
  return (
    <RequirePermission permission="config:read">
      <PageHeader title={t('admin.nav.couriers')} intro="The couriers customers can pick when they register an expected package. Turning a courier off hides it from new registrations; items that already use it keep its name." />
      {!data && loading ? <Loading /> : !data ? <ErrorState error={error} onRetry={reload} /> : <Editor config={data} onSaved={reload} />}
    </RequirePermission>
  );
}
