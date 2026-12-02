'use client';

import { DEFAULT_REWARDS_SETTINGS, OFFER_LINE_CODES, rewardsSettings, type PlatformConfig, type RewardsSettings } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, PageHeader, Td } from '@/components/ui';
import { inr } from '@/lib/format';
import { ReferralList, ReferralSettingsForm } from '@/components/admin/AdminReferrals';

const LINE_LABELS: Record<(typeof OFFER_LINE_CODES)[number], string> = {
  SERVICE_FEE: 'Service fee', HANDLING: 'Handling', PACKAGING: 'Packaging', STORAGE: 'Storage', OTHER: 'Other charges',
  INTERNATIONAL_SHIPPING: 'International shipping (carrier)', DOMESTIC_SHIPPING: 'Domestic shipping', PRODUCT: 'Product price',
};

interface Report {
  outstandingByExpiryMonth: { month: string; amountInr: number }[];
  outstandingInr: number;
  pendingInr: number;
  reservedInr: number;
  customersWithCredit: number;
  months: { month: string; issuedInr: number; redeemedInr: number; returnedInr: number; expiredInr: number; reversedInr: number }[];
}

const rupees = (paise: number) => String(paise / 100);
const paise = (v: FormDataEntryValue | null) => Math.round(Number(v) * 100);

/** Earning, redemption and expiry rules. Saved in the platform configuration (no deployment needed). */
function Settings({ config, onSaved }: { config: PlatformConfig; onSaved: () => void }) {
  const { can } = useAdmin();
  const s = rewardsSettings(config);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rewards: RewardsSettings = {
      enabled: f.get('enabled') === 'on',
      inrPerCredit: Number(f.get('inrPerCredit')),
      eligibleLineCodes: OFFER_LINE_CODES.filter((c) => f.get(`line:${c}`) === 'on'),
      minRedeemInr: paise(f.get('minRedeem')),
      maxRedeemPct: Number(f.get('maxRedeemPct')),
      expiryDays: Number(f.get('expiryDays')),
      expiryReminderDays: Number(f.get('expiryReminderDays')),
      adjustLimitInr: paise(f.get('adjustLimit')),
      monthlyIssueAlertInr: paise(f.get('monthlyAlert')),
    };
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: config.version, rewards } });
      setMsg({ tone: 'success', text: 'Settings saved. They apply to new orders from now on.' });
      onSaved();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  const disabled = !can('config:write');
  return (
    <Card>
      <h2 className="font-bold">Settings</h2>
      <form onSubmit={save} className="mt-4 space-y-5" data-testid="rewards-settings">
        <Checkbox name="enabled" defaultChecked={s.enabled} disabled={disabled} label="Credit is switched on: customers earn it and can use it at checkout" />
        <p className="-mt-3 text-xs text-charcoal-600">Keep it off in production until the accountant and RBI sign-off. Credit already issued is kept either way.</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Input name="inrPerCredit" label="Rupees of fees per credit earned" type="number" min={1} step={1} required defaultValue={s.inrPerCredit} disabled={disabled} hint={`${s.inrPerCredit} → ${(100 / s.inrPerCredit).toFixed(1)}% back. 1 credit = ₹1.`} />
          <Input name="minRedeem" label="Least balance before credit can be used (₹)" type="number" min={0} step={1} required defaultValue={rupees(s.minRedeemInr)} disabled={disabled} />
          <Input name="maxRedeemPct" label="Most of an order's eligible fees credit can pay (%)" type="number" min={1} max={100} step={1} required defaultValue={s.maxRedeemPct} disabled={disabled} />
          <Input name="expiryDays" label="Credit expires after (days)" type="number" min={30} max={1825} step={1} required defaultValue={s.expiryDays} disabled={disabled} hint="365 = 12 months, counted from when it becomes available." />
          <Input name="expiryReminderDays" label="Remind customers before expiry (days)" type="number" min={1} max={90} step={1} required defaultValue={s.expiryReminderDays} disabled={disabled} />
          <Input name="adjustLimit" label="Largest manual adjustment without finance (₹)" type="number" min={0} step={1} required defaultValue={rupees(s.adjustLimitInr)} disabled={disabled} />
          <Input name="monthlyAlert" label="Alert when credit issued in a month passes (₹)" type="number" min={0} step={1} required defaultValue={rupees(s.monthlyIssueAlertInr)} disabled={disabled} hint="0 = no alert." />
        </div>
        <fieldset className="rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold">Charges that earn credit and can be paid with it</legend>
          <div className="grid gap-2 md:grid-cols-2">
            {OFFER_LINE_CODES.map((c) => <Checkbox key={c} name={`line:${c}`} defaultChecked={s.eligibleLineCodes.includes(c)} disabled={disabled} label={LINE_LABELS[c]} />)}
          </div>
          <p className="mt-2 text-xs text-charcoal-600">RootsLocker&apos;s own fees by default ({DEFAULT_REWARDS_SETTINGS.eligibleLineCodes.map((c) => LINE_LABELS[c].toLowerCase()).join(', ')}). Product value and carrier charges pass straight through to sellers and carriers.</p>
        </fieldset>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {!disabled && <Button type="submit" loading={busy}>Save settings</Button>}
      </form>
    </Card>
  );
}

/** The liability: credit outstanding by the month it expires, and what moved in each month of this year. */
function CreditReport() {
  const year = new Date().getFullYear();
  const { data, error, loading, reload } = useAdminApi<Report>(`/admin/rewards/report?from=${year}-01-01&to=${year}-12-31`);
  if (!data && loading) return <Loading />;
  if (!data) return <ErrorState error={error} onRetry={reload} />;
  return (
    <Card>
      <h2 className="font-bold">Outstanding credit</h2>
      <p className="mt-1 text-sm text-charcoal-700" data-testid="credit-outstanding">
        {inr(data.outstandingInr)} available to {data.customersWithCredit} customers · {inr(data.pendingInr)} pending (orders not completed) · {inr(data.reservedInr)} on unpaid orders
      </p>
      {data.outstandingByExpiryMonth.length > 0 && (
        <div className="mt-4"><DataTable head={['Expires in', 'Amount']}>
          {data.outstandingByExpiryMonth.map((r) => <tr key={r.month}><Td>{r.month}</Td><Td>{inr(r.amountInr)}</Td></tr>)}
        </DataTable></div>
      )}
      <h3 className="mt-6 font-bold">{year} by month</h3>
      {data.months.length === 0 ? <p className="mt-2 text-sm text-charcoal-600">No movements yet.</p> : (
        <div className="mt-2"><DataTable head={['Month', 'Issued', 'Used', 'Given back', 'Expired', 'Taken back']}>
          {data.months.map((m) => (
            <tr key={m.month}><Td>{m.month}</Td><Td>{inr(m.issuedInr)}</Td><Td>{inr(m.redeemedInr)}</Td><Td>{inr(m.returnedInr)}</Td><Td>{inr(m.expiredInr)}</Td><Td>{inr(m.reversedInr)}</Td></tr>
          ))}
        </DataTable></div>
      )}
      <p className="mt-3 text-xs text-charcoal-600">Issued = earned on completed orders, referral rewards and manual additions. The accountant decides how outstanding credit is carried in the books.</p>
    </Card>
  );
}

export default function AdminRewards() {
  const { data, error, loading, reload } = useAdminApi<PlatformConfig>('/admin/config');
  return (
    <RequirePermission permission="rewards:read">
      <PageHeader title="RootsLocker Credit" intro="The rewards wallet: customers earn credit on our fees and use it on later orders. Each customer's credit, history and manual adjustments are on their customer page." />
      <div className="space-y-6">
        {!data && loading ? <Loading /> : !data ? <ErrorState error={error} onRetry={reload} /> : <Settings config={data} onSaved={reload} />}
        <CreditReport />
        {data && <ReferralSettingsForm config={data} onSaved={reload} />}
        <ReferralList />
      </div>
    </RequirePermission>
  );
}
