'use client';

import { useRef, useState } from 'react';
import {
  RESEARCH_CONFIDENCE, SHIP_RULE_TYPES, SHIP_STATUSES, ALL_COUNTRIES, EU_GROUP, SHIP_CHECK_ORIGIN,
  type PlatformConfig, type ShipCategory, type ShipCheckLogEntry, type ShipCheckResult, type ShipDestination, type ShipNotice,
  type ShipRule, type ShipRuleType, type ShipSource, type ShipStatus, type ShoppingListItem,
} from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { StatusBadge, countryName } from '@/components/ship-check/ShipCheckResult';
import { Alert, Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Td, Textarea, cx } from '@/components/ui';
import { messages, t } from '@/i18n';
import { date } from '@/lib/format';

type Message = { tone: 'success' | 'error'; text: string };
type Overview = { rules: ShipRule[]; categories: ShipCategory[]; destinations: ShipDestination[]; euMembers: string[]; notices: ShipNotice[]; sources: ShipSource[] };
type RuleDraft = Partial<ShipRule> & { ruleType: ShipRuleType };
type FlaggedItem = ShoppingListItem & { customer?: { userId: string; fullName: string; email: string } };
const k = 'admin.shipCheck';
const link = 'font-semibold text-navy-800 underline';
const danger = 'font-semibold text-[#7A3522] underline';

/** Runs an admin call and reports the outcome as a message. */
function useAction(onDone: () => void) {
  const [msg, setMsg] = useState<Message>();
  async function act(fn: () => Promise<unknown>, ok: string | ((r: never) => string)) {
    setMsg(undefined);
    try {
      const res = await fn();
      setMsg({ tone: 'success', text: typeof ok === 'string' ? ok : ok(res as never) });
      onDone();
      return true;
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
      return false;
    }
  }
  return { msg, setMsg, act };
}

const ruleCountry = (r: Pick<ShipRule, 'country'>) => (r.country === ALL_COUNTRIES ? t(`${k}.allDestinations`) : r.country === EU_GROUP ? 'European Union' : r.country === SHIP_CHECK_ORIGIN ? 'India' : countryName(r.country));

function rulePayload(r: RuleDraft) {
  return {
    ruleType: r.ruleType, country: r.country ?? '', category: r.category ?? '', status: r.status ?? 'needs_review',
    customerExplanation: r.customerExplanation ?? '', internalNotes: r.internalNotes || undefined, sourceUrl: r.sourceUrl || undefined,
    researchConfidence: r.researchConfidence ?? 'low', maxQuantity: r.maxQuantity ?? null, verified: !!r.verified, lastVerifiedDate: r.lastVerifiedDate ?? '',
  };
}

function RuleForm({ draft, data, onCancel, onSaved }: { draft: RuleDraft; data: Overview; onCancel: () => void; onSaved: (m: Message) => void }) {
  const [r, setR] = useState<RuleDraft>(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<RuleDraft>) => setR((x) => ({ ...x, ...patch }));
  const existing = !!r.id;
  const importCountries = data.destinations.map((d) => d.code);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (existing) await adminApi(`/admin/ship-check/rules/${r.id}`, { method: 'PUT', body: { ...rulePayload(r), expectedVersion: r.version } });
      else await adminApi('/admin/ship-check/rules', { body: rulePayload(r) });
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
        <Select label={t(`${k}.fields.ruleType`)} value={r.ruleType} disabled={existing} onChange={(e) => {
          const ruleType = e.target.value as ShipRuleType;
          set({ ruleType, country: ruleType === 'export' ? SHIP_CHECK_ORIGIN : ruleType === 'carrier' ? ALL_COUNTRIES : importCountries[0] });
        }}>
          {SHIP_RULE_TYPES.map((x) => <option key={x} value={x}>{t(`${k}.type.${x}`)}</option>)}
        </Select>
        <Select label={t(`${k}.fields.country`)} value={r.country ?? ''} disabled={existing || r.ruleType !== 'import'} onChange={(e) => set({ country: e.target.value })}>
          {r.ruleType === 'export' && <option value={SHIP_CHECK_ORIGIN}>India (IN)</option>}
          {r.ruleType === 'carrier' && <option value={ALL_COUNTRIES}>{t(`${k}.allDestinations`)}</option>}
          {r.ruleType === 'import' && data.destinations.map((d) => <option key={d.code} value={d.code}>{d.name} ({d.code})</option>)}
        </Select>
        <Select label={t(`${k}.fields.category`)} value={r.category ?? ''} disabled={existing} required onChange={(e) => set({ category: e.target.value })}>
          <option value="">—</option>
          {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select label={t(`${k}.fields.status`)} value={r.status ?? 'needs_review'} onChange={(e) => set({ status: e.target.value as ShipStatus })}>
          {SHIP_STATUSES.map((x) => <option key={x} value={x}>{t(`site.shipCheck.status.${x}`)}</option>)}
        </Select>
        <Select label={t(`${k}.fields.researchConfidence`)} value={r.researchConfidence ?? 'low'} onChange={(e) => set({ researchConfidence: e.target.value as ShipRule['researchConfidence'] })}>
          {RESEARCH_CONFIDENCE.map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
        <div className="grid grid-cols-2 gap-2">
          <Input type="number" min={0} step="any" label={t(`${k}.fields.maxQuantity`)} value={r.maxQuantity?.value ?? ''} optional
            onChange={(e) => set({ maxQuantity: e.target.value ? { value: Number(e.target.value), unit: r.maxQuantity?.unit ?? 'pieces' } : undefined })} />
          <Input label={t(`${k}.fields.unit`)} value={r.maxQuantity?.unit ?? ''} disabled={!r.maxQuantity} placeholder="pieces"
            onChange={(e) => r.maxQuantity && set({ maxQuantity: { ...r.maxQuantity, unit: e.target.value } })} />
        </div>
        <div className="md:col-span-3"><Textarea label={t(`${k}.fields.explanation`)} hint={t(`${k}.fields.explanationHint`)} value={r.customerExplanation ?? ''} onChange={(e) => set({ customerExplanation: e.target.value })} required maxLength={800} rows={3} /></div>
        <div className="md:col-span-3"><Textarea label={t(`${k}.fields.internalNotes`)} value={r.internalNotes ?? ''} onChange={(e) => set({ internalNotes: e.target.value })} maxLength={2000} rows={2} optional /></div>
        <div className="md:col-span-2"><Input type="url" label={t(`${k}.fields.sourceUrl`)} value={r.sourceUrl ?? ''} onChange={(e) => set({ sourceUrl: e.target.value })} optional placeholder="https://" /></div>
        <Input type="date" label={t(`${k}.fields.lastVerifiedDate`)} value={r.lastVerifiedDate ?? ''} onChange={(e) => set({ lastVerifiedDate: e.target.value })} optional />
        <div className="md:col-span-3"><Checkbox checked={!!r.verified} onChange={(e) => set({ verified: e.target.checked })} label={t(`${k}.fields.verified`)} /></div>
        {error && <div className="md:col-span-3"><Alert tone="error">{error}</Alert></div>}
        <div className="flex gap-2 md:col-span-3">
          <Button type="submit" loading={busy}>{t(`${k}.save`)}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>{t(`${k}.cancel`)}</Button>
        </div>
      </form>
    </Card>
  );
}

/** A rule table with edit / mark verified / delete actions. */
function RuleTable({ rules, data, onEdit, act }: { rules: ShipRule[]; data: Overview; onEdit: (r: ShipRule) => void; act: ReturnType<typeof useAction>['act'] }) {
  const catName = (id: string) => data.categories.find((c) => c.id === id)?.name ?? id;
  if (!rules.length) return <EmptyState title={t('common.none')} />;
  return (
    <DataTable head={messages<string[]>(`${k}.cols`)} caption={t(`${k}.title`)}>
      {rules.map((r) => (
        <tr key={r.id} data-testid={`rule-${r.id}`}>
          <Td>{t(`${k}.type.${r.ruleType}`)}<span className="block text-xs text-muted">{ruleCountry(r)}</span></Td>
          <Td><span className="font-medium">{catName(r.category)}</span><span className="block font-mono text-xs text-muted">{r.id}</span></Td>
          <Td><StatusBadge status={r.status} short />{r.maxQuantity && <span className="mt-1 block text-xs text-muted">{t(`${k}.max`, { ...r.maxQuantity })}</span>}</Td>
          <Td><span className="block max-w-md text-xs">{r.customerExplanation}</span>{r.internalNotes && <span className="mt-1 block max-w-md text-xs italic text-muted">{r.internalNotes}</span>}</Td>
          <Td>
            <Badge tone={r.researchConfidence === 'low' ? 'red' : r.researchConfidence === 'medium' ? 'accent' : 'green'}>{r.researchConfidence}</Badge>
            {r.sourceUrl && <a className="mt-1 block text-xs underline" href={r.sourceUrl} target="_blank" rel="noreferrer">{t(`${k}.source`)}</a>}
          </Td>
          <Td>{r.verified ? <><Badge tone="green">{date(r.lastVerifiedDate)}</Badge>{r.verifiedBy && <span className="block text-xs text-muted">{r.verifiedBy}</span>}</> : <Badge tone="blue">{t(`${k}.toVerify`)}</Badge>}</Td>
          <Td className="whitespace-nowrap">
            <button type="button" className={cx(link, 'mr-3')} onClick={() => onEdit(r)}>{t(`${k}.edit`)}</button>
            <button type="button" className={cx(link, 'mr-3')} data-testid={`verify-${r.id}`} onClick={() => act(() => adminApi(`/admin/ship-check/rules/${r.id}/verify`, { body: { expectedVersion: r.version } }), t(`${k}.verifiedMsg`))}>
              {r.verified ? t(`${k}.reverify`) : t(`${k}.markVerified`)}
            </button>
            <button type="button" className={danger} onClick={() => window.confirm(t(`${k}.confirmDelete`, { id: r.id })) && act(() => adminApi(`/admin/ship-check/rules/${r.id}`, { method: 'DELETE' }), t(`${k}.deleted`))}>
              {t(`${k}.delete`)}
            </button>
          </Td>
        </tr>
      ))}
    </DataTable>
  );
}

function TestBox({ data }: { data: Overview }) {
  const [res, setRes] = useState<{ result: ShipCheckResult; categoryNames: string[] }>();
  const [error, setError] = useState<string>();
  const countries = [...data.destinations.filter((d) => d.code !== EU_GROUP).map((d) => d.code), ...data.euMembers].sort();
  return (
    <Card>
      <h2 className="font-bold">{t(`${k}.test`)}</h2>
      <p className="mt-1 text-sm text-muted">{t(`${k}.testHint`)}</p>
      <form className="mt-3 grid gap-2 sm:grid-cols-5 sm:items-end" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setError(undefined);
        try {
          setRes(await adminApi('/admin/ship-check/test', { body: {
            hsCode: String(f.get('hs') || '') || undefined, category: String(f.get('cat') || '') || undefined,
            destination: f.get('dest'), quantity: Number(f.get('qty')) || undefined,
          } }));
        } catch (err) {
          setRes(undefined);
          setError(errorText(err));
        }
      }}>
        <Input name="hs" label="HS code" maxLength={10} inputMode="numeric" placeholder="040590" optional />
        <Select name="cat" label={t(`${k}.fields.category`)}><option value="">{t(`${k}.fromHsCode`)}</option>{data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Select name="dest" label={t(`${k}.fields.country`)}>{countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</Select>
        <Input name="qty" type="number" min={1} label={t('site.shipCheck.quantity')} optional />
        <Button type="submit" variant="secondary">{t(`${k}.testButton`)}</Button>
      </form>
      {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
      {res && (
        <div className="mt-3 space-y-1 text-sm" data-testid="admin-test-result">
          <div className="flex flex-wrap items-center gap-2"><StatusBadge status={res.result.status} /><span className="text-muted">{res.categoryNames.join(' / ') || t(`${k}.noCategory`)}</span></div>
          {res.result.reviewReasons.length > 0 && <p className="text-xs text-muted">{res.result.reviewReasons.map((r) => t(`site.shipCheck.reviewReason.${r}`)).join(' · ')}</p>}
          <ul className="text-xs">
            {[...res.result.rules.export, ...res.result.rules.import, ...res.result.rules.carrier].map((r) => (
              <li key={r.ruleId}><span className="font-mono">{r.ruleId}</span> — {t(`site.shipCheck.status.${r.status}`)}{r.verified ? '' : ` (${t(`${k}.toVerify`)})`}</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function RulesTab({ data, reload, view }: { data: Overview; reload: () => void; view: 'all' | 'verify' | 'reverify' }) {
  const path = view === 'verify' ? '/admin/ship-check/to-verify' : view === 'reverify' ? '/admin/ship-check/to-reverify' : null;
  const list = useAdminApi<{ items: ShipRule[] }>(path);
  const [editing, setEditing] = useState<RuleDraft>();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [country, setCountry] = useState('');
  const [status, setStatus] = useState('');
  const [verified, setVerified] = useState('');
  const { msg, setMsg, act } = useAction(() => { reload(); void list.reload(); });
  const source = path ? list.data?.items ?? [] : data.rules;
  const countries = [...new Set(data.rules.map((r) => r.country))].sort();
  const shown = source.filter((r) =>
    (!type || r.ruleType === type) && (!country || r.country === country) && (!status || r.status === status) && (!verified || String(r.verified) === verified) &&
    (!q || `${r.id} ${r.customerExplanation} ${r.internalNotes ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const verifiedCount = data.rules.filter((r) => r.verified).length;

  if (path && list.loading && !list.data) return <Loading />;
  if (path && list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  return (
    <div className="space-y-4">
      {view === 'all' ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{t(`${k}.counts`, { total: data.rules.length, verified: verifiedCount, unverified: data.rules.length - verifiedCount })}</p>
          <Button onClick={() => setEditing({ ruleType: 'import', country: data.destinations[0]?.code, status: 'needs_review', researchConfidence: 'low', verified: false })}>+ {t(`${k}.add`)}</Button>
        </div>
      ) : (
        <Alert>{t(`${k}.${view === 'verify' ? 'verifyIntro' : 'reverifyIntro'}`, { count: source.length })}</Alert>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {editing && <RuleForm key={editing.id ?? 'new'} draft={editing} data={data} onCancel={() => setEditing(undefined)} onSaved={(m) => { setEditing(undefined); setMsg(m); reload(); void list.reload(); }} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input label={t(`${k}.search`)} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select label={t(`${k}.fields.ruleType`)} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">{t(`${k}.allTypes`)}</option>
          {SHIP_RULE_TYPES.map((x) => <option key={x} value={x}>{t(`${k}.type.${x}`)}</option>)}
        </Select>
        <Select label={t(`${k}.fields.country`)} value={country} onChange={(e) => setCountry(e.target.value)}>
          <option value="">{t(`${k}.allCountries`)}</option>
          {countries.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Select label={t(`${k}.fields.status`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('common.all')}</option>
          {SHIP_STATUSES.map((x) => <option key={x} value={x}>{t(`site.shipCheck.status.${x}`)}</option>)}
        </Select>
        {view === 'all' && (
          <Select label={t(`${k}.verifiedFilter`)} value={verified} onChange={(e) => setVerified(e.target.value)}>
            <option value="">{t(`${k}.allRules`)}</option>
            <option value="false">{t(`${k}.toVerify`)}</option>
            <option value="true">{t(`${k}.verifiedOnly`)}</option>
          </Select>
        )}
      </div>
      <RuleTable rules={shown} data={data} onEdit={(r) => { setEditing(r); window.scrollTo({ top: 0, behavior: 'smooth' }); }} act={act} />
      {view === 'all' && <TestBox data={data} />}
    </div>
  );
}

function CategoriesCard({ data, reload }: { data: Overview; reload: () => void }) {
  const [editing, setEditing] = useState<ShipCategory | 'new'>();
  const { msg, act } = useAction(reload);
  const used = (id: string) => data.rules.filter((r) => r.category === id).length;
  const current = editing === 'new' ? undefined : editing;
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-bold">{t(`${k}.categories`)}</h2>
        <Button variant="secondary" onClick={() => setEditing('new')}>+ {t(`${k}.addCategory`)}</Button>
      </div>
      <p className="mb-3 text-sm text-muted">{t(`${k}.categoriesIntro`)}</p>
      {msg && <div className="mb-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {editing && (
        <form key={current?.id ?? 'new'} className="mb-4 grid gap-3 rounded-xl bg-mist-100 p-3 md:grid-cols-3" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const ok = await act(() => adminApi('/admin/ship-check/categories', { method: 'PUT', body: {
            id: String(f.get('id')), name: String(f.get('name')), hsPrefixes: String(f.get('prefixes') ?? '').split(/[\s,]+/).filter(Boolean),
          } }), t(`${k}.saved`));
          if (ok) setEditing(undefined);
        }}>
          <Input name="id" label="ID" defaultValue={current?.id} readOnly={!!current} required placeholder="dairy_ghee" />
          <Input name="name" label={t(`${k}.name`)} defaultValue={current?.name} required />
          <Input name="prefixes" label={t(`${k}.prefixes`)} defaultValue={current?.hsPrefixes.join(', ')} placeholder="0405, 040590" optional />
          <div className="flex gap-2 md:col-span-3"><Button type="submit">{t(`${k}.save`)}</Button><Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>{t(`${k}.cancel`)}</Button></div>
        </form>
      )}
      <DataTable head={['ID', t(`${k}.name`), t(`${k}.prefixes`), t(`${k}.rulesCol`), '']}>
        {data.categories.map((c) => (
          <tr key={c.id}>
            <Td className="font-mono text-xs">{c.id}</Td><Td>{c.name}</Td><Td className="font-mono text-xs">{c.hsPrefixes.join(', ') || '—'}</Td><Td>{used(c.id)}</Td>
            <Td className="whitespace-nowrap">
              <button type="button" className={cx(link, 'mr-3')} onClick={() => setEditing(c)}>{t(`${k}.edit`)}</button>
              <button type="button" className={danger} onClick={() => window.confirm(t(`${k}.confirmDelete`, { id: c.id })) && act(() => adminApi(`/admin/ship-check/categories/${c.id}`, { method: 'DELETE' }), t(`${k}.deleted`))}>{t(`${k}.delete`)}</button>
            </Td>
          </tr>
        ))}
      </DataTable>
    </Card>
  );
}

function DestinationsCard({ data, reload }: { data: Overview; reload: () => void }) {
  const { msg, act } = useAction(reload);
  return (
    <Card>
      <h2 className="mb-1 font-bold">{t(`${k}.destinations`)}</h2>
      <p className="mb-3 text-sm text-muted">{t(`${k}.destinationsIntro`)}</p>
      {msg && <div className="mb-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <DataTable head={[t(`${k}.code`), t(`${k}.name`), t(`${k}.rulesCol`), t(`${k}.active`), '']}>
        {data.destinations.map((d) => (
          <tr key={d.code}>
            <Td className="font-mono">{d.code}</Td><Td>{d.name}</Td><Td>{data.rules.filter((r) => r.country === d.code).length}</Td>
            <Td>{d.active ? <Badge tone="green">{t(`${k}.yes`)}</Badge> : <Badge>{t(`${k}.no`)}</Badge>}</Td>
            <Td className="whitespace-nowrap">
              <button type="button" className={cx(link, 'mr-3')} onClick={() => act(() => adminApi('/admin/ship-check/destinations', { method: 'PUT', body: { ...d, active: !d.active } }), t(`${k}.saved`))}>{d.active ? t(`${k}.deactivate`) : t(`${k}.activate`)}</button>
              <button type="button" className={danger} onClick={() => window.confirm(t(`${k}.confirmDelete`, { id: d.code })) && act(() => adminApi(`/admin/ship-check/destinations/${d.code}`, { method: 'DELETE' }), t(`${k}.deleted`))}>{t(`${k}.delete`)}</button>
            </Td>
          </tr>
        ))}
      </DataTable>
      <form className="mt-4 grid gap-3 sm:grid-cols-[8rem_1fr_auto] sm:items-end" onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        if (await act(() => adminApi('/admin/ship-check/destinations', { method: 'PUT', body: { code: String(f.get('code')), name: String(f.get('name')), active: true } }), t(`${k}.saved`))) form.reset();
      }}>
        <Input name="code" label={t(`${k}.code`)} required maxLength={2} placeholder="NZ" />
        <Input name="name" label={t(`${k}.name`)} required placeholder="New Zealand" />
        <Button type="submit" variant="secondary">{t(`${k}.addDestination`)}</Button>
      </form>
      <form className="mt-5 grid gap-3" onSubmit={(e) => {
        e.preventDefault();
        const members = String(new FormData(e.currentTarget).get('eu') ?? '').split(/[\s,]+/).filter(Boolean);
        void act(() => adminApi('/admin/ship-check/eu-members', { method: 'PUT', body: { members } }), t(`${k}.saved`));
      }}>
        <Textarea name="eu" label={t(`${k}.euMembers`)} hint={t(`${k}.euMembersHint`)} defaultValue={data.euMembers.join(', ')} rows={2} />
        <div><Button type="submit" variant="secondary">{t(`${k}.saveEu`)}</Button></div>
      </form>
    </Card>
  );
}

function NoticesCard({ data, reload }: { data: Overview; reload: () => void }) {
  const [editing, setEditing] = useState<Partial<ShipNotice>>();
  const { msg, act } = useAction(reload);
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-bold">{t(`${k}.notices`)}</h2>
        <Button variant="secondary" onClick={() => setEditing({ severity: 'info', verified: false, active: true })}>+ {t(`${k}.addNotice`)}</Button>
      </div>
      <p className="mb-3 text-sm text-muted">{t(`${k}.noticesIntro`)}</p>
      {msg && <div className="mb-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {editing && (
        <form key={editing.id ?? 'new'} className="mb-4 grid gap-3 rounded-xl bg-mist-100 p-3 md:grid-cols-3" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const ok = await act(() => adminApi('/admin/ship-check/notices', { method: 'PUT', body: {
            id: editing.id, country: String(f.get('country')), severity: f.get('severity'), text: String(f.get('text')), sourceUrl: String(f.get('sourceUrl') || '') || undefined,
            internalNotes: String(f.get('internalNotes') || '') || undefined, verified: f.get('verified') === 'on', active: f.get('active') === 'on',
          } }), t(`${k}.saved`));
          if (ok) setEditing(undefined);
        }}>
          <Select name="country" label={t(`${k}.fields.country`)} defaultValue={editing.country}>{data.destinations.map((d) => <option key={d.code} value={d.code}>{d.name} ({d.code})</option>)}</Select>
          <Select name="severity" label={t(`${k}.severity`)} defaultValue={editing.severity}><option value="info">info</option><option value="warning">warning</option></Select>
          <Input name="sourceUrl" type="url" label={t(`${k}.fields.sourceUrl`)} defaultValue={editing.sourceUrl} optional />
          <div className="md:col-span-3"><Textarea name="text" label={t(`${k}.noticeText`)} defaultValue={editing.text} required maxLength={600} rows={2} /></div>
          <div className="md:col-span-3"><Textarea name="internalNotes" label={t(`${k}.fields.internalNotes`)} defaultValue={editing.internalNotes} maxLength={2000} rows={2} optional /></div>
          <Checkbox name="verified" defaultChecked={editing.verified} label={t(`${k}.noticeVerified`)} />
          <Checkbox name="active" defaultChecked={editing.active} label={t(`${k}.active`)} />
          <div className="flex gap-2 md:col-span-3"><Button type="submit">{t(`${k}.save`)}</Button><Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>{t(`${k}.cancel`)}</Button></div>
        </form>
      )}
      <ul className="space-y-2">
        {data.notices.map((n) => (
          <li key={n.id} className="rounded-xl border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{n.country}</span><Badge tone={n.severity === 'warning' ? 'accent' : 'blue'}>{n.severity}</Badge>
              {n.verified ? <Badge tone="green">{t(`${k}.verifiedOnly`)}</Badge> : <Badge>{t(`${k}.toVerify`)}</Badge>}
              {!n.active && <Badge>{t(`${k}.inactive`)}</Badge>}
            </div>
            <p className="mt-1">{n.text}</p>
            {n.internalNotes && <p className="mt-1 text-xs italic text-muted">{n.internalNotes}</p>}
            <div className="mt-2 flex gap-3 text-xs">
              <button type="button" className={link} onClick={() => setEditing(n)}>{t(`${k}.edit`)}</button>
              <button type="button" className={danger} onClick={() => window.confirm(t(`${k}.confirmDelete`, { id: n.id })) && act(() => adminApi(`/admin/ship-check/notices/${n.id}`, { method: 'DELETE' }), t(`${k}.deleted`))}>{t(`${k}.delete`)}</button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SourcesCard({ data, reload }: { data: Overview; reload: () => void }) {
  const { msg, act } = useAction(reload);
  return (
    <Card>
      <h2 className="mb-1 font-bold">{t(`${k}.sources`)}</h2>
      <p className="mb-3 text-sm text-muted">{t(`${k}.sourcesIntro`)}</p>
      {msg && <div className="mb-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <DataTable head={[t(`${k}.key`), 'URL', '']}>
        {data.sources.map((s) => (
          <tr key={s.key}>
            <Td className="font-mono text-xs">{s.key}</Td>
            <Td><a className="break-all text-xs underline" href={s.url} target="_blank" rel="noreferrer">{s.url}</a></Td>
            <Td><button type="button" className={danger} onClick={() => window.confirm(t(`${k}.confirmDelete`, { id: s.key })) && act(() => adminApi(`/admin/ship-check/sources/${s.key}`, { method: 'DELETE' }), t(`${k}.deleted`))}>{t(`${k}.delete`)}</button></Td>
          </tr>
        ))}
      </DataTable>
      <form className="mt-4 grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end" onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        if (await act(() => adminApi('/admin/ship-check/sources', { method: 'PUT', body: { key: String(f.get('key')).toUpperCase(), url: String(f.get('url')) } }), t(`${k}.saved`))) form.reset();
      }}>
        <Input name="key" label={t(`${k}.key`)} required placeholder="JP_AQS" />
        <Input name="url" type="url" label="URL" required placeholder="https://" />
        <Button type="submit" variant="secondary">{t(`${k}.saveSource`)}</Button>
      </form>
    </Card>
  );
}

function ItemsTab({ data, queue }: { data: Overview; queue: boolean }) {
  const [status, setStatus] = useState('');
  const [destination, setDestination] = useState('');
  const qs = new URLSearchParams({ ...(queue ? { queue: '1' } : {}), ...(status ? { status } : {}), ...(destination ? { destination } : {}) });
  const { data: res, error, loading, reload } = useAdminApi<{ items: FlaggedItem[] }>(`/admin/ship-check/items?${qs}`);
  const { can } = useAdmin();
  const { msg, act } = useAction(() => void reload());
  const countries = [...data.destinations.filter((d) => d.code !== EU_GROUP).map((d) => d.code), ...data.euMembers].sort();
  return (
    <div className="space-y-4">
      <Alert>{t(`${k}.${queue ? 'queueIntro' : 'flaggedIntro'}`)}</Alert>
      {!queue && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select label={t(`${k}.fields.status`)} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t(`${k}.allFlagged`)}</option>
            {SHIP_STATUSES.map((x) => <option key={x} value={x}>{t(`site.shipCheck.status.${x}`)}</option>)}
          </Select>
          <Select label={t(`${k}.fields.country`)} value={destination} onChange={(e) => setDestination(e.target.value)}>
            <option value="">{t(`${k}.allCountries`)}</option>
            {countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
          </Select>
        </div>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {loading && !res ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !res?.items.length ? <EmptyState title={t('common.none')} /> : (
        <DataTable head={messages<string[]>(`${k}.itemCols`)}>
          {res.items.map((i) => (
            <tr key={i.id} data-testid="flagged-item">
              <Td><span className="font-medium">{i.productName}</span> × {i.quantity}{i.productUrl && <a className="block text-xs underline" href={i.productUrl} target="_blank" rel="noreferrer">{t(`${k}.link`)}</a>}</Td>
              <Td>{i.customer ? <>{i.customer.fullName}<span className="block text-xs text-muted">{i.customer.email}</span></> : '—'}</Td>
              <Td>{i.check ? countryName(i.check.result.destination) : '—'}</Td>
              <Td>
                {i.check ? <StatusBadge status={i.check.result.status} short /> : <Badge>{i.checkState.toLowerCase()}</Badge>}
                {i.check && <span className="mt-1 block text-xs text-muted">{i.check.hsCode} · {i.check.result.categoryIds.join(', ') || '—'}{i.categoryOverride ? ` (${t(`${k}.customerCategory`)})` : ''}</span>}
                {i.check && i.check.result.reviewReasons.length > 0 && <span className="block text-xs text-muted">{i.check.result.reviewReasons.map((r) => t(`site.shipCheck.reviewReason.${r}`)).join(' · ')}</span>}
              </Td>
              <Td>{i.requestedIn ? i.requestedIn.requestNumber : '—'}</Td>
              <Td>
                {i.staffReview ? (
                  <span className="text-xs"><StatusBadge status={i.staffReview.result} short /><span className="block text-muted">{i.staffReview.by}{i.staffReview.note ? ` — ${i.staffReview.note}` : ''}</span></span>
                ) : can('shopping:write') ? (
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void act(() => adminApi(`/admin/ship-check/items/${i.id}/review`, { body: { result: f.get('result'), note: String(f.get('note') || '') || undefined } }), t(`${k}.reviewSaved`));
                  }}>
                    <select name="result" aria-label={t(`${k}.correctResult`)} defaultValue={i.check?.result.status ?? 'needs_review'} className="rounded-lg border border-line px-2 py-1 text-xs">
                      {SHIP_STATUSES.map((x) => <option key={x} value={x}>{t(`site.shipCheck.statusShort.${x}`)}</option>)}
                    </select>
                    <input name="note" aria-label={t(`${k}.note`)} placeholder={t(`${k}.note`)} maxLength={500} className="w-32 rounded-lg border border-line px-2 py-1 text-xs" />
                    <button type="submit" className={cx(link, 'text-xs')}>{t(`${k}.saveReview`)}</button>
                  </form>
                ) : '—'}
              </Td>
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  );
}

type LogSummary = {
  total: number; byStatus: Record<string, number>; unavailable: number; needProductName: number;
  topProducts: { product: string; count: number; hsCode?: string; category?: string; status?: ShipStatus }[];
  topReviewCategories: { category: string; destination: string; count: number; example: string; reasons: string[] }[];
  recent: ShipCheckLogEntry[];
};

function LogTab({ data }: { data: Overview }) {
  const [days, setDays] = useState(30);
  const log = useAdminApi<LogSummary>(`/admin/ship-check/log?days=${days}`);
  const catName = (id?: string) => (id && data.categories.find((c) => c.id === id)?.name) || id || '—';
  if (log.loading && !log.data) return <Loading />;
  if (log.error || !log.data) return <ErrorState error={log.error} onRetry={log.reload} />;
  const s = log.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <Select label={t(`${k}.logDays`)} value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-40">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t(`${k}.daysN`, { days: d })}</option>)}
        </Select>
        <p className="pb-3 text-sm text-muted">{t(`${k}.logStats`, { total: s.total, unavailable: s.unavailable, needName: s.needProductName })}</p>
        <div className="flex flex-wrap gap-2 pb-3">{Object.entries(s.byStatus).map(([v, n]) => <span key={v} className="inline-flex items-center gap-1"><StatusBadge status={v as ShipStatus} short /> {n}</span>)}</div>
      </div>
      {s.total === 0 && <Alert>{t(`${k}.noSearches`)}</Alert>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-bold">{t(`${k}.topProducts`)}</h2>
          <DataTable head={messages<string[]>(`${k}.topProductCols`)}>
            {s.topProducts.map((p) => <tr key={p.product}><Td>{p.product}</Td><Td>{p.count}</Td><Td>{catName(p.category)}<span className="block font-mono text-xs text-muted">{p.hsCode}</span></Td><Td>{p.status && <StatusBadge status={p.status} short />}</Td></tr>)}
          </DataTable>
        </Card>
        <Card>
          <h2 className="mb-1 font-bold">{t(`${k}.topReview`)}</h2>
          <p className="mb-3 text-sm text-muted">{t(`${k}.topReviewIntro`)}</p>
          <DataTable head={messages<string[]>(`${k}.topReviewCols`)}>
            {s.topReviewCategories.map((c) => (
              <tr key={`${c.category}|${c.destination}`}>
                <Td>{catName(c.category)}</Td><Td>{countryName(c.destination)}</Td><Td>{c.count}</Td>
                <Td><span className="text-xs">{c.example}</span><span className="block text-xs text-muted">{c.reasons.map((r) => t(`site.shipCheck.reviewReason.${r}`)).join(' · ')}</span></Td>
              </tr>
            ))}
          </DataTable>
        </Card>
      </div>
      <Card>
        <h2 className="mb-3 font-bold">{t(`${k}.recent`)}</h2>
        <DataTable head={messages<string[]>(`${k}.recentCols`)}>
          {s.recent.map((e) => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap">{date(e.at, true)}</Td>
              <Td>{e.channel.replace(/_/g, ' ').toLowerCase()}{e.storeDomain ? ` · ${e.storeDomain}` : ''}</Td>
              <Td>{e.productText}</Td>
              <Td>{catName(e.category)}<span className="block font-mono text-xs text-muted">{e.hsCode}</span></Td>
              <Td>{e.destination}</Td>
              <Td>{e.status ? <StatusBadge status={e.status} short /> : <span className="text-xs text-muted">{e.outcome.replace(/_/g, ' ').toLowerCase()}</span>}</Td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </div>
  );
}

type ImportResult = Record<'categories' | 'destinations' | 'sources' | 'notices' | 'rules', { added: number; updated: number; unchanged: number }> & { legacy?: { retired: number } };

function DataTab({ reload }: { reload: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'merge' | 'add-missing'>('add-missing');
  const [busy, setBusy] = useState(false);
  const { msg, setMsg, act } = useAction(reload);
  const summary = (r: ImportResult) => t(`${k}.importDone`, {
    rules: `${r.rules.added}/${r.rules.updated}`, categories: `${r.categories.added}/${r.categories.updated}`, notices: `${r.notices.added}/${r.notices.updated}`,
  }) + (r.legacy?.retired ? ` ${t(`${k}.legacyRetired`, { count: r.legacy.retired })}` : '');

  async function exportJson() {
    try {
      const dataset = await adminApi<unknown>('/admin/ship-check/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(dataset, null, 2)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `rootslocker-ship-rules-${new Date().toISOString().slice(0, 10)}.json` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  async function importJson(e: React.FormEvent) {
    e.preventDefault();
    const f = file.current?.files?.[0];
    if (!f) return;
    setBusy(true);
    let dataset: unknown;
    try {
      dataset = JSON.parse(await f.text());
    } catch {
      setBusy(false);
      return setMsg({ tone: 'error', text: t(`${k}.badJson`) });
    }
    await act(() => adminApi<ImportResult>('/admin/ship-check/import', { body: { dataset, mode } }), summary);
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Card>
        <h2 className="font-bold">{t(`${k}.export`)}</h2>
        <p className="mt-1 text-sm text-muted">{t(`${k}.exportIntro`)}</p>
        <Button className="mt-3" variant="secondary" onClick={exportJson}>{t(`${k}.download`)}</Button>
      </Card>
      <Card>
        <h2 className="font-bold">{t(`${k}.import`)}</h2>
        <p className="mt-1 text-sm text-muted">{t(`${k}.importIntro`)}</p>
        <form className="mt-3 grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end" onSubmit={importJson}>
          <label className="text-sm font-semibold">{t(`${k}.file`)}<input ref={file} type="file" accept="application/json,.json" required className="mt-1 block w-full text-sm" /></label>
          <Select label={t(`${k}.mode`)} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="add-missing">{t(`${k}.modeAddMissing`)}</option>
            <option value="merge">{t(`${k}.modeMerge`)}</option>
          </Select>
          <Button type="submit" loading={busy}>{t(`${k}.importButton`)}</Button>
        </form>
      </Card>
      <Card>
        <h2 className="font-bold">{t(`${k}.starter`)}</h2>
        <p className="mt-1 text-sm text-muted">{t(`${k}.starterIntro`)}</p>
        <Button className="mt-3" variant="secondary" onClick={() => act(() => adminApi<ImportResult>('/admin/ship-check/load-starter', { body: {} }), summary)}>{t(`${k}.loadStarter`)}</Button>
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
        try {
          await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: data.version, shipCheck: {
            whatsappNumber: String(f.get('whatsapp') ?? '').replace(/\D/g, ''),
            dailyClassificationLimit: Number(f.get('limit')),
            storeDomains: String(f.get('domains') ?? '').split(/\s+/).map((d) => d.trim().toLowerCase()).filter(Boolean),
          } } });
          setMsg({ tone: 'success', text: t(`${k}.settingsSaved`) });
          void reload();
        } catch (err) {
          setMsg({ tone: 'error', text: errorText(err) });
        }
      }}>
        <Input name="whatsapp" label={t(`${k}.whatsapp`)} defaultValue={s.whatsappNumber} disabled={!editable} required inputMode="numeric" />
        <Input name="limit" type="number" min={0} max={100000} label={t(`${k}.dailyLimit`)} defaultValue={s.dailyClassificationLimit} disabled={!editable} required />
        <div className="md:col-span-2"><Textarea name="domains" label={t(`${k}.storeDomains`)} defaultValue={s.storeDomains.join('\n')} rows={6} disabled={!editable} /></div>
        {msg && <div className="md:col-span-2"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
        {editable && <div><Button type="submit">{t(`${k}.saveSettings`)}</Button></div>}
      </form>
    </Card>
  );
}

const TABS = ['rules', 'verify', 'reverify', 'reference', 'queue', 'flagged', 'log', 'data', 'settings'] as const;
type Tab = (typeof TABS)[number];

function ShipCheckAdmin() {
  const [tab, setTab] = useState<Tab>('rules');
  const { data, error, loading, reload } = useAdminApi<Overview>('/admin/ship-check/data');
  const { can } = useAdmin();
  const tabs = TABS.filter((x) => (x === 'queue' || x === 'flagged' ? can('shopping:read') : true));
  const refresh = () => void reload();
  return (
    <>
      <PageHeader title={t(`${k}.title`)} intro={t(`${k}.intro`)} />
      <div role="tablist" className="mb-6 flex gap-2 overflow-x-auto pb-1">
        {tabs.map((x) => (
          <button key={x} role="tab" aria-selected={tab === x} type="button" onClick={() => setTab(x)}
            className={cx('whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold', tab === x ? 'bg-navy-800 text-white' : 'bg-charcoal-900/5 text-charcoal-900')}>
            {t(`${k}.tabs.${x}`)}
          </button>
        ))}
      </div>
      {tab === 'settings' ? <SettingsTab /> : loading && !data ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
        <>
          {(tab === 'rules' || tab === 'verify' || tab === 'reverify') && <RulesTab key={tab} data={data} reload={refresh} view={tab === 'rules' ? 'all' : tab} />}
          {tab === 'reference' && (
            <div className="space-y-4">
              <CategoriesCard data={data} reload={refresh} />
              <DestinationsCard data={data} reload={refresh} />
              <NoticesCard data={data} reload={refresh} />
              <SourcesCard data={data} reload={refresh} />
            </div>
          )}
          {(tab === 'queue' || tab === 'flagged') && <ItemsTab key={tab} data={data} queue={tab === 'queue'} />}
          {tab === 'log' && <LogTab data={data} />}
          {tab === 'data' && <DataTab reload={refresh} />}
        </>
      )}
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
