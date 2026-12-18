'use client';

import { DEFAULT_DUTY_RULES, DUTY_CATEGORIES, DUTY_DISCLAIMER, getCountry, type DutyCategory, type DutyConfidence, type DutyRule, type PlatformConfig } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Input, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';

type Config = PlatformConfig & { warnings: string[] };

/** A rule as typed in the form: numbers are kept as text until saved, so a field can be blank. */
type Row = Omit<DutyRule, 'inrPerUnit' | 'dutyFreeUpTo' | 'taxFreeUpTo' | 'giftAllowance' | 'lowValueDutyPerLine' | 'taxPct' | 'foodTaxPct' | 'taxableValuePct' | 'dutyPct' | 'extraDutyPct' | 'waiveIfTotalBelow' | 'clearanceFee'> & {
  inrPerUnit: string; dutyFreeUpTo: string; taxFreeUpTo: string; giftAllowance: string; lowValueDutyPerLine: string; taxPct: string; foodTaxPct: string;
  taxableValuePct: string; dutyPct: Partial<Record<DutyCategory, string>>; extraDutyPct: string; waiveIfTotalBelow: string; clearanceFee: string;
};

const str = (n: number | undefined) => (n === undefined ? '' : String(n));
const toRow = (r: DutyRule): Row => ({
  ...r,
  inrPerUnit: str(r.inrPerUnit), dutyFreeUpTo: str(r.dutyFreeUpTo), taxFreeUpTo: str(r.taxFreeUpTo), giftAllowance: str(r.giftAllowance),
  lowValueDutyPerLine: str(r.lowValueDutyPerLine), taxPct: str(r.taxPct), foodTaxPct: str(r.foodTaxPct), taxableValuePct: str(r.taxableValuePct),
  dutyPct: Object.fromEntries(Object.entries(r.dutyPct).map(([k, v]) => [k, str(v)])), extraDutyPct: str(r.extraDutyPct),
  waiveIfTotalBelow: str(r.waiveIfTotalBelow), clearanceFee: str(r.clearanceFee),
});
const opt = (s: string) => (s.trim() === '' ? undefined : Number(s));
const req = (s: string) => Number(s.trim() || 0);
function toRule(r: Row): DutyRule {
  const optional = { giftAllowance: opt(r.giftAllowance), lowValueDutyPerLine: opt(r.lowValueDutyPerLine), foodTaxPct: opt(r.foodTaxPct), taxableValuePct: opt(r.taxableValuePct), extraDutyPct: opt(r.extraDutyPct), waiveIfTotalBelow: opt(r.waiveIfTotalBelow), clearanceFee: opt(r.clearanceFee) };
  return {
    country: r.country, currency: r.currency.trim().toUpperCase(), inrPerUnit: req(r.inrPerUnit), dutyFreeUpTo: req(r.dutyFreeUpTo), taxFreeUpTo: req(r.taxFreeUpTo),
    taxPct: req(r.taxPct), valueBasis: r.valueBasis, confidence: r.confidence, lastChecked: r.lastChecked,
    dutyPct: Object.fromEntries(Object.entries(r.dutyPct).filter(([, v]) => v !== undefined && v.trim() !== '').map(([k, v]) => [k, Number(v)])),
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v !== undefined)),
    ...(r.sourceUrl?.trim() ? { sourceUrl: r.sourceUrl.trim() } : {}),
    ...(r.note?.trim() ? { note: r.note.trim() } : {}),
  };
}

const CONFIDENCE: Record<DutyConfidence, { label: string; tone: 'green' | 'neutral' | 'accent' }> = {
  GOOD: { label: 'Reliable', tone: 'green' },
  FAIR: { label: 'Varies by item', tone: 'neutral' },
  LOW: { label: 'Confirm before quoting', tone: 'accent' },
};
/** Every duty rate is 0 (Hong Kong, Singapore). */
const noDuty = (r: Row) => !req(r.extraDutyPct) && !req(r.lowValueDutyPerLine) && Object.values(r.dutyPct).every((v) => !req(v ?? ''));
const countryName = (code: string) => getCountry(code)?.name ?? code;
const today = () => new Date().toISOString().slice(0, 10);

function RuleEditor({ row, onChange, onRemove }: { row: Row; onChange: (p: Partial<Row>) => void; onRemove: () => void }) {
  const num = (k: keyof Row, label: string, hint?: string, step = 'any') => (
    <Input label={label} type="number" min={0} step={step} value={row[k] as string} onChange={(e) => onChange({ [k]: e.target.value } as Partial<Row>)} hint={hint} optional={!['inrPerUnit', 'dutyFreeUpTo', 'taxFreeUpTo', 'taxPct'].includes(k)} />
  );
  const c = row.currency || 'local currency';
  return (
    <div className="space-y-5 border-t border-charcoal-900/10 pt-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Input label="Currency" value={row.currency} maxLength={3} required pattern="[A-Za-z]{3}" onChange={(e) => onChange({ currency: e.target.value.toUpperCase() })} hint="3-letter code. Limits and fees are in it." />
        {num('inrPerUnit', `₹ per 1 ${c}`, 'Used only when Configuration → Exchange rates has no rate for this currency')}
        {num('dutyFreeUpTo', `No duty up to (${c})`, 'Goods value. 0 = duty on every parcel')}
        {num('taxFreeUpTo', `No VAT/GST up to (${c})`, 'Goods value. 0 = tax on every parcel')}
        {num('taxPct', 'VAT/GST (%)')}
        {num('foodTaxPct', 'VAT/GST on food (%)', 'Blank = same as above')}
        <Select label="Tax and duty are worked out on" value={row.valueBasis} onChange={(e) => onChange({ valueBasis: e.target.value as Row['valueBasis'] })}>
          <option value="GOODS_AND_SHIPPING">Goods + shipping + insurance (CIF)</option>
          <option value="GOODS">Goods only</option>
        </Select>
        {num('giftAllowance', `Gift allowance (${c})`, 'Personal gifts up to this pay nothing. Blank = none')}
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Customs duty by contents (%)</legend>
        <p className="mb-3 text-xs text-charcoal-600">A blank category uses “Other goods”.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {DUTY_CATEGORIES.map((d) => (
            <Input key={d.id} label={d.label} type="number" min={0} step="any" value={row.dutyPct[d.id] ?? ''} onChange={(e) => onChange({ dutyPct: { ...row.dutyPct, [d.id]: e.target.value } })} />
          ))}
        </div>
      </fieldset>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">Special rules</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {num('extraDutyPct', 'Extra duty on every category (%)', 'E.g. a country’s additional duty on products of India')}
          {num('lowValueDutyPerLine', `Flat duty per item line within the duty-free limit (${c})`, 'The EU’s €3 per item line')}
          {num('taxableValuePct', 'Taxed on % of the price', 'Japan: 60. Also used for the limits')}
          {num('waiveIfTotalBelow', `Nothing collected below (${c})`, 'Switzerland: CHF 5')}
          {num('clearanceFee', `Typical carrier clearance fee (${c})`, 'Added only when duty or tax is due')}
        </div>
      </details>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Select label="How reliable are these rates?" value={row.confidence} onChange={(e) => onChange({ confidence: e.target.value as DutyConfidence })} hint="Shown to staff in the calculator and quotation builder">
          <option value="GOOD">Reliable</option>
          <option value="FAIR">Varies by item</option>
          <option value="LOW">Confirm before quoting</option>
        </Select>
        <Input label="Last checked" type="date" required value={row.lastChecked} onChange={(e) => onChange({ lastChecked: e.target.value })} hint={<button type="button" className="text-xs underline" onClick={() => onChange({ lastChecked: today() })}>Set to today</button>} />
        <div className="lg:col-span-2"><Input label="Source link" type="url" value={row.sourceUrl ?? ''} onChange={(e) => onChange({ sourceUrl: e.target.value })} optional /></div>
      </div>
      <Textarea label="Note for staff" rows={2} maxLength={600} value={row.note ?? ''} onChange={(e) => onChange({ note: e.target.value })} optional hint="Shown with the estimate to staff only (what is not modelled, what to confirm)." />
      <div className="flex justify-end"><Button type="button" variant="danger" onClick={onRemove}>Remove {countryName(row.country)}</Button></div>
    </div>
  );
}

function Editor({ config, onSaved }: { config: Config; onSaved: () => void }) {
  const { can } = useAdmin();
  const editable = can('config:write');
  const [enabled, setEnabled] = useState(config.customsDuty.enabled);
  const [showOnQuotations, setShowOnQuotations] = useState(config.customsDuty.showOnQuotations);
  const [rows, setRows] = useState<Row[]>(config.customsDuty.rules.map(toRow));
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState('');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const patch = (country: string, p: Partial<Row>) => setRows((r) => r.map((x) => (x.country === country ? { ...x, ...p } : x)));

  function add() {
    if (!adding || rows.some((r) => r.country === adding)) return;
    const seed = DEFAULT_DUTY_RULES.find((r) => r.country === adding);
    const row = toRow(seed ?? { country: adding, currency: '', inrPerUnit: 1, dutyFreeUpTo: 0, taxFreeUpTo: 0, taxPct: 0, valueBasis: 'GOODS_AND_SHIPPING', dutyPct: { other: 0 }, confidence: 'LOW', lastChecked: today() });
    setRows((r) => [...r, row].sort((a, b) => countryName(a.country).localeCompare(countryName(b.country))));
    setOpen(adding);
    setAdding('');
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: config.version, customsDuty: { enabled, showOnQuotations, rules: rows.map(toRule) } } });
      setMsg({ tone: 'success', text: 'Customs duty settings saved. The change is recorded in the audit log.' });
      onSaved();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  const sorted = [...rows].sort((a, b) => countryName(a.country).localeCompare(countryName(b.country)));
  return (
    <form onSubmit={save} className="space-y-6" key={config.version}>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <fieldset disabled={!editable || busy} className="space-y-6">
        <Card>
          <h2 className="mb-3 font-bold">Where estimates are shown</h2>
          <div className="space-y-2">
            <Checkbox label="Show estimates to staff in the shipping calculator" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <Checkbox label="Also show the estimate to customers under the total of new shipping quotations" checked={showOnQuotations} onChange={(e) => setShowOnQuotations(e.target.checked)} disabled={!enabled} />
          </div>
          <p className="mt-3 text-xs text-charcoal-600">{DUTY_DISCLAIMER} Quotations already sent keep the estimate they were created with.</p>
        </Card>
        <Card>
          <h2 className="mb-1 font-bold">Rates by destination</h2>
          <p className="mb-4 text-sm text-charcoal-600">Open a destination to edit it. Update “Last checked” whenever you confirm a destination’s rates.</p>
          <ul className="divide-y divide-charcoal-900/10" data-testid="duty-rules">
            {sorted.map((r) => {
              const conf = CONFIDENCE[r.confidence];
              const isOpen = open === r.country;
              return (
                <li key={r.country} className="py-3">
                  <button type="button" className="flex w-full flex-wrap items-center gap-3 text-left" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : r.country)}>
                    <span className="min-w-40 flex-1 font-semibold">{countryName(r.country)} <span className="font-normal text-charcoal-500">({r.country})</span></span>
                    <span className="text-sm text-charcoal-700">
                      {[noDuty(r) ? 'No duty' : req(r.dutyFreeUpTo) > 0 ? `No duty up to ${r.currency} ${r.dutyFreeUpTo}` : 'Duty on every parcel', req(r.taxPct) > 0 ? `${r.taxPct}% VAT/GST` : 'No VAT/GST'].join(' · ')}
                    </span>
                    <span className="text-xs text-charcoal-500">Checked {r.lastChecked}</span>
                    <Badge tone={conf.tone}>{conf.label}</Badge>
                    <span aria-hidden className="text-charcoal-500">{isOpen ? '▴' : '▾'}</span>
                  </button>
                  {isOpen && <div className="mt-3"><RuleEditor row={r} onChange={(p) => patch(r.country, p)} onRemove={() => { setRows((x) => x.filter((y) => y.country !== r.country)); setOpen(undefined); }} /></div>}
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="w-64"><CountrySelect label="Add a destination" value={adding} onChange={(e) => setAdding(e.target.value)} /></div>
            <Button type="button" variant="secondary" onClick={add} disabled={!adding || rows.some((r) => r.country === adding)}>Add</Button>
          </div>
        </Card>
        {editable && <Button type="submit" loading={busy}>{t('common.save')}</Button>}
      </fieldset>
    </form>
  );
}

export default function AdminCustomsDuty() {
  const { data, error, loading, reload } = useAdminApi<Config>('/admin/config');
  return (
    <RequirePermission permission="config:read">
      <PageHeader title={t('admin.nav.customsDuty')} intro="The rates behind the approximate import duty and tax shown in the shipping calculator and on shipping quotations. RootsLocker never charges these: the recipient pays them on arrival." />
      {!data && loading ? <Loading /> : !data ? <ErrorState error={error} onRetry={reload} /> : <Editor config={data} onSaved={reload} />}
    </RequirePermission>
  );
}
