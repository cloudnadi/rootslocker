'use client';

import { useState } from 'react';
import { SHIP_RULE_STATUSES, SHIP_RULE_TYPES, type PlatformConfig, type ShipCheckLogEntry, type ShipCheckResult, type ShipRule, type ShipRuleType } from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { VerdictBadge, countryName } from '@/components/ship-check/ShipCheckResult';
import { Alert, Badge, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, PageHeader, Select, Td, Textarea, cx } from '@/components/ui';
import { messages, t } from '@/i18n';
import { date } from '@/lib/format';

type Message = { tone: 'success' | 'error'; text: string };
type Draft = Partial<ShipRule> & { ruleType: ShipRuleType };
const k = 'admin.shipCheck';
const today = () => new Date().toISOString().slice(0, 10);

function payload(r: Draft) {
  return {
    hsPrefix: r.hsPrefix ?? '', country: r.country ?? '', ruleType: r.ruleType, status: r.status ?? 'ALLOWED', label: r.label ?? '', explanation: r.explanation ?? '',
    internalNotes: r.internalNotes || undefined, sourceUrl: r.sourceUrl ?? '', lastVerifiedDate: r.lastVerifiedDate ?? '', verified: !!r.verified,
  };
}

function RuleForm({ draft, onCancel, onSaved }: { draft: Draft; onCancel: () => void; onSaved: (m: Message) => void }) {
  const [r, setR] = useState<Draft>(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setR((x) => ({ ...x, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (r.id) await adminApi(`/admin/ship-check/rules/${r.id}`, { method: 'PUT', body: { ...payload(r), expectedVersion: r.version } });
      else await adminApi('/admin/ship-check/rules', { body: payload(r) });
      onSaved({ tone: 'success', text: t(`${k}.saved`) });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-accent-400">
      <form onSubmit={save} className="grid gap-4 md:grid-cols-3" data-testid="rule-form">
        <Input label={t(`${k}.fields.hsPrefix`)} value={r.hsPrefix ?? ''} onChange={(e) => set({ hsPrefix: e.target.value.trim() })} required inputMode="numeric" maxLength={6} />
        <Select label={t(`${k}.fields.ruleType`)} value={r.ruleType} onChange={(e) => { const ruleType = e.target.value as ShipRuleType; set({ ruleType, country: ruleType === 'EXPORT' ? 'IN' : ruleType === 'CARRIER' ? '*' : r.country === 'IN' || r.country === '*' ? 'JP' : r.country }); }}>
          {SHIP_RULE_TYPES.map((x) => <option key={x} value={x}>{t(`${k}.type.${x}`)}</option>)}
        </Select>
        <Input label={t(`${k}.fields.country`)} hint={t(`${k}.fields.countryHint`)} value={r.country ?? ''} onChange={(e) => set({ country: e.target.value.toUpperCase() })} required maxLength={2} />
        <Select label={t(`${k}.fields.status`)} value={r.status ?? 'ALLOWED'} onChange={(e) => set({ status: e.target.value as ShipRule['status'] })}>
          {SHIP_RULE_STATUSES.map((x) => <option key={x} value={x}>{t(`${k}.status.${x}`)}</option>)}
        </Select>
        <div className="md:col-span-2"><Input label={t(`${k}.fields.label`)} value={r.label ?? ''} onChange={(e) => set({ label: e.target.value })} required maxLength={120} /></div>
        <div className="md:col-span-3"><Textarea label={t(`${k}.fields.explanation`)} hint={t(`${k}.fields.explanationHint`)} value={r.explanation ?? ''} onChange={(e) => set({ explanation: e.target.value })} required maxLength={600} rows={2} /></div>
        <div className="md:col-span-3"><Textarea label={t(`${k}.fields.internalNotes`)} value={r.internalNotes ?? ''} onChange={(e) => set({ internalNotes: e.target.value })} maxLength={2000} rows={2} optional /></div>
        <div className="md:col-span-2"><Input type="url" label={t(`${k}.fields.sourceUrl`)} value={r.sourceUrl ?? ''} onChange={(e) => set({ sourceUrl: e.target.value })} optional placeholder="https://" /></div>
        <Input type="date" label={t(`${k}.fields.lastVerifiedDate`)} value={r.lastVerifiedDate ?? ''} onChange={(e) => set({ lastVerifiedDate: e.target.value })} optional />
        <div className="md:col-span-3">
          <Checkbox checked={!!r.verified} onChange={(e) => set({ verified: e.target.checked, lastVerifiedDate: e.target.checked && !r.lastVerifiedDate ? today() : r.lastVerifiedDate })} label={t(`${k}.fields.verified`)} />
        </div>
        {error && <div className="md:col-span-3"><Alert tone="error">{error}</Alert></div>}
        <div className="flex gap-2 md:col-span-3">
          <Button type="submit" loading={busy}>{t(`${k}.save`)}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>{t(`${k}.cancel`)}</Button>
        </div>
      </form>
    </Card>
  );
}

function TestCode({ destinations }: { destinations: string[] }) {
  const [res, setRes] = useState<ShipCheckResult>();
  const [error, setError] = useState<string>();
  return (
    <Card>
      <h2 className="font-bold">{t(`${k}.test`)}</h2>
      <p className="mt-1 text-sm text-muted">{t(`${k}.testHint`)}</p>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setError(undefined);
        try {
          setRes((await adminApi<{ result: ShipCheckResult }>('/admin/ship-check/test', { body: { hsCode: f.get('hs'), destination: f.get('dest') } })).result);
        } catch (err) {
          setRes(undefined);
          setError(errorText(err));
        }
      }}>
        <Input name="hs" label="HS code" required maxLength={7} inputMode="numeric" placeholder="040590" className="w-32" />
        <Select name="dest" label={t(`${k}.fields.country`)}>{destinations.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</Select>
        <Button type="submit" variant="secondary">{t(`${k}.testButton`)}</Button>
      </form>
      {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
      {res && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-testid="admin-test-result">
          <VerdictBadge verdict={res.verdict} />
          {res.parts.map((p) => <span key={p.ruleType} className="text-muted">{t(`${k}.type.${p.ruleType}`)}: {t(`site.shipCheck.verdict.${p.verdict}`)}{p.matchedPrefix ? ` (${p.matchedPrefix})` : ''}</span>)}
        </div>
      )}
    </Card>
  );
}

function RulesTab({ destinations }: { destinations: string[] }) {
  const { data, error, loading, reload } = useAdminApi<{ items: ShipRule[] }>('/admin/ship-check/rules');
  const [editing, setEditing] = useState<Draft>();
  const [msg, setMsg] = useState<Message>();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [country, setCountry] = useState('');
  const [verified, setVerified] = useState('');
  const rules = data?.items ?? [];
  const countries = [...new Set(rules.map((r) => r.country))].sort();
  const shown = rules.filter((r) =>
    (!type || r.ruleType === type) && (!country || r.country === country) && (!verified || String(r.verified) === verified) &&
    (!q || `${r.hsPrefix} ${r.label} ${r.explanation}`.toLowerCase().includes(q.toLowerCase())));

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(undefined);
    try {
      await fn();
      setMsg({ tone: 'success', text: ok });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  if (loading && !data) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const verifiedCount = rules.filter((r) => r.verified).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{t(`${k}.counts`, { total: rules.length, verified: verifiedCount, unverified: rules.length - verifiedCount })}</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEditing({ ruleType: 'IMPORT', country: destinations[0] ?? 'JP', status: 'ALLOWED', verified: false })}>+ {t(`${k}.add`)}</Button>
          <Button variant="secondary" onClick={() => act(async () => {
            const res = await adminApi<{ added: number; skipped: number }>('/admin/ship-check/rules/load-starter', { body: {} });
            setMsg({ tone: 'success', text: t(`${k}.starterLoaded`, res) });
          }, '')}>{t(`${k}.loadStarter`)}</Button>
        </div>
      </div>
      {msg?.text && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {editing && <RuleForm key={editing.id ?? 'new'} draft={editing} onCancel={() => setEditing(undefined)} onSaved={(m) => { setEditing(undefined); setMsg(m); void reload(); }} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input label={t(`${k}.search`)} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select label={t(`${k}.fields.ruleType`)} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">{t(`${k}.allTypes`)}</option>
          {SHIP_RULE_TYPES.map((x) => <option key={x} value={x}>{t(`${k}.type.${x}`)}</option>)}
        </Select>
        <Select label={t(`${k}.fields.country`)} value={country} onChange={(e) => setCountry(e.target.value)}>
          <option value="">{t(`${k}.allCountries`)}</option>
          {countries.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Select label={t(`${k}.fields.verified`).split(' —')[0]} value={verified} onChange={(e) => setVerified(e.target.value)}>
          <option value="">{t(`${k}.allRules`)}</option>
          <option value="false">{t(`${k}.toVerify`)}</option>
          <option value="true">{t(`${k}.verifiedOnly`)}</option>
        </Select>
      </div>
      <DataTable head={messages<string[]>(`${k}.cols`)} caption={t(`${k}.title`)}>
        {shown.map((r) => (
          <tr key={r.id} data-testid={`rule-${r.ruleType}-${r.country}-${r.hsPrefix}`}>
            <Td className="font-mono">{r.hsPrefix}</Td>
            <Td>{t(`${k}.type.${r.ruleType}`)}</Td>
            <Td>{r.country}</Td>
            <Td><Badge tone={r.status === 'ALLOWED' ? 'green' : r.status === 'LIMITED' ? 'accent' : 'red'}>{t(`${k}.status.${r.status}`)}</Badge></Td>
            <Td><span className="font-medium">{r.label}</span><span className="mt-0.5 block max-w-md text-xs text-muted">{r.explanation}</span></Td>
            <Td>{r.verified ? <Badge tone="green">{date(r.lastVerifiedDate)}</Badge> : <Badge tone="blue">{t(`${k}.toVerify`)}</Badge>}</Td>
            <Td className="whitespace-nowrap">
              <button type="button" className="mr-3 font-semibold text-navy-800 underline" onClick={() => setEditing(r)}>{t(`${k}.edit`)}</button>
              {!r.verified && (
                <button type="button" className="mr-3 font-semibold text-navy-800 underline" onClick={() => act(() => adminApi(`/admin/ship-check/rules/${r.id}`, { method: 'PUT', body: { ...payload({ ...r, verified: true, lastVerifiedDate: today() }), expectedVersion: r.version } }), t(`${k}.saved`))}>
                  {t(`${k}.markVerified`)}
                </button>
              )}
              <button type="button" className="font-semibold text-[#7A3522] underline" onClick={() => window.confirm(t(`${k}.confirmDelete`, { type: t(`${k}.type.${r.ruleType}`), prefix: r.hsPrefix, label: r.label })) && act(() => adminApi(`/admin/ship-check/rules/${r.id}`, { method: 'DELETE' }), t(`${k}.deleted`))}>
                {t(`${k}.delete`)}
              </button>
            </Td>
          </tr>
        ))}
      </DataTable>
      <TestCode destinations={destinations} />
    </div>
  );
}

type LogSummary = {
  total: number; byVerdict: Record<string, number>; unavailable: number; needProductName: number;
  topProducts: { product: string; count: number; hsCode?: string; category?: string; verdict?: ShipCheckLogEntry['verdict'] }[];
  topHsCodes: { hsCode: string; count: number; category?: string; verdict?: ShipCheckLogEntry['verdict'] }[];
  missingRules: { hsCode: string; count: number; category?: string; example: string }[];
  recent: ShipCheckLogEntry[];
};

function LogTab({ onAddRule }: { onAddRule: (hsPrefix: string, label?: string) => void }) {
  const [days, setDays] = useState(30);
  const { data, error, loading, reload } = useAdminApi<LogSummary>(`/admin/ship-check/log?days=${days}`);
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <Select label={t(`${k}.logDays`)} value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-40">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{d} days</option>)}
        </Select>
        <p className="pb-3 text-sm text-muted">{t(`${k}.logStats`, { total: data.total, unavailable: data.unavailable, needName: data.needProductName })}</p>
        <div className="flex flex-wrap gap-2 pb-3">{Object.entries(data.byVerdict).map(([v, n]) => <span key={v} className="inline-flex items-center gap-1"><VerdictBadge verdict={v as never} /> {n}</span>)}</div>
      </div>
      {data.total === 0 && <Alert>{t(`${k}.noSearches`)}</Alert>}
      {data.missingRules.length > 0 && (
        <Card>
          <h2 className="mb-3 font-bold">{t(`${k}.missingRules`)}</h2>
          <DataTable head={['HS code', 'Category', 'Searches', 'Example', '']}>
            {data.missingRules.map((m) => (
              <tr key={m.hsCode}><Td className="font-mono">{m.hsCode}</Td><Td>{m.category}</Td><Td>{m.count}</Td><Td>{m.example}</Td>
                <Td><button type="button" className="font-semibold text-navy-800 underline" onClick={() => onAddRule(m.hsCode, m.category)}>{t(`${k}.addRuleFor`)}</button></Td></tr>
            ))}
          </DataTable>
        </Card>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-bold">{t(`${k}.topProducts`)}</h2>
          <DataTable head={['Product', 'Searches', 'HS code', 'Result']}>
            {data.topProducts.map((p) => <tr key={p.product}><Td>{p.product}</Td><Td>{p.count}</Td><Td className="font-mono">{p.hsCode}</Td><Td>{p.verdict && <VerdictBadge verdict={p.verdict} />}</Td></tr>)}
          </DataTable>
        </Card>
        <Card>
          <h2 className="mb-3 font-bold">{t(`${k}.topHsCodes`)}</h2>
          <DataTable head={['HS code', 'Category', 'Searches', 'Result']}>
            {data.topHsCodes.map((p) => <tr key={p.hsCode}><Td className="font-mono">{p.hsCode}</Td><Td>{p.category}</Td><Td>{p.count}</Td><Td>{p.verdict && <VerdictBadge verdict={p.verdict} />}</Td></tr>)}
          </DataTable>
        </Card>
      </div>
      <Card>
        <h2 className="mb-3 font-bold">{t(`${k}.recent`)}</h2>
        <DataTable head={['When', 'Where', 'Product', 'HS code', 'Destination', 'Result']}>
          {data.recent.map((e) => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap">{date(e.at, true)}</Td>
              <Td>{e.channel.replace(/_/g, ' ').toLowerCase()}{e.storeDomain ? ` · ${e.storeDomain}` : ''}</Td>
              <Td>{e.productText}</Td>
              <Td className="font-mono">{e.hsCode}</Td>
              <Td>{e.destination}</Td>
              <Td>{e.verdict ? <VerdictBadge verdict={e.verdict} /> : <span className="text-xs text-muted">{e.outcome.replace(/_/g, ' ').toLowerCase()}</span>}</Td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </div>
  );
}

function SettingsTab() {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<PlatformConfig>('/admin/config');
  const [msg, setMsg] = useState<Message>();
  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const s = data.shipCheck;
  const editable = can('config:write');
  return (
    <Card>
      <p className="mb-4 text-sm text-muted">{t(`${k}.settingsIntro`)}</p>
      {!editable && <div className="mb-4"><Alert tone="warning">{t(`${k}.settingsReadOnly`)}</Alert></div>}
      <form className="grid gap-4 md:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const list = (v: FormDataEntryValue | null, sep: RegExp) => String(v ?? '').split(sep).map((x) => x.trim()).filter(Boolean);
        try {
          await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: data.version, shipCheck: {
            destinations: list(f.get('destinations'), /[\s,]+/).map((c) => c.toUpperCase()),
            whatsappNumber: String(f.get('whatsapp') ?? '').replace(/\D/g, ''),
            dailyClassificationLimit: Number(f.get('limit')),
            storeDomains: list(f.get('domains'), /\s+/).map((d) => d.toLowerCase()),
          } } });
          setMsg({ tone: 'success', text: t(`${k}.settingsSaved`) });
          void reload();
        } catch (err) {
          setMsg({ tone: 'error', text: errorText(err) });
        }
      }}>
        <Input name="destinations" label={t(`${k}.destinations`)} hint={t(`${k}.destinationsHint`)} defaultValue={s.destinations.join(', ')} disabled={!editable} required />
        <Input name="whatsapp" label={t(`${k}.whatsapp`)} defaultValue={s.whatsappNumber} disabled={!editable} required inputMode="numeric" />
        <Input name="limit" type="number" min={0} max={100000} label={t(`${k}.dailyLimit`)} defaultValue={s.dailyClassificationLimit} disabled={!editable} required />
        <div className="md:col-span-2"><Textarea name="domains" label={t(`${k}.storeDomains`)} defaultValue={s.storeDomains.join('\n')} rows={6} disabled={!editable} /></div>
        {msg && <div className="md:col-span-2"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
        {editable && <div><Button type="submit">{t(`${k}.saveSettings`)}</Button></div>}
      </form>
    </Card>
  );
}

function ShipCheckAdmin() {
  const [tab, setTab] = useState<'rules' | 'log' | 'settings'>('rules');
  const [prefill, setPrefill] = useState<{ hsPrefix: string; label?: string }>();
  const config = useAdminApi<PlatformConfig>('/admin/config');
  const destinations = config.data?.shipCheck.destinations ?? ['JP'];
  return (
    <>
      <PageHeader title={t(`${k}.title`)} intro={t(`${k}.intro`)} />
      <div role="tablist" className="mb-6 flex gap-2 overflow-x-auto">
        {(['rules', 'log', 'settings'] as const).map((x) => (
          <button key={x} role="tab" aria-selected={tab === x} type="button" onClick={() => setTab(x)}
            className={cx('whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold', tab === x ? 'bg-navy-800 text-white' : 'bg-charcoal-900/5 text-charcoal-900')}>
            {t(`${k}.tabs.${x}`)}
          </button>
        ))}
      </div>
      {tab === 'rules' && (
        <>
          {prefill && (
            <div className="mb-4">
              <RuleForm
                draft={{ ruleType: 'IMPORT', country: destinations[0] ?? 'JP', hsPrefix: prefill.hsPrefix, label: prefill.label, status: 'ALLOWED', verified: false }}
                onCancel={() => setPrefill(undefined)}
                onSaved={() => setPrefill(undefined)}
              />
            </div>
          )}
          <RulesTab key={prefill ? 'p' : 'r'} destinations={destinations} />
        </>
      )}
      {tab === 'log' && <LogTab onAddRule={(hsPrefix, label) => { setPrefill({ hsPrefix, label }); setTab('rules'); }} />}
      {tab === 'settings' && <SettingsTab />}
    </>
  );
}

export default function ShipCheckAdminPage() {
  return (
    <RequirePermission permission="shipcheck:manage">
      <ShipCheckAdmin />
    </RequirePermission>
  );
}
