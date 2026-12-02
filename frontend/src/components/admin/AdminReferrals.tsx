'use client';

import { referralSettings, type PlatformConfig, type Referral, type ReferralSettings } from '@rootslocker/shared';
import { useState } from 'react';
import { useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, Td } from '@/components/ui';
import { date } from '@/lib/format';

type Row = Referral & { referrerName?: string; referredName?: string };

const STATUS: Record<Referral['status'], string> = {
  PENDING: 'Signed up, no qualifying order yet', QUALIFIED: 'Paid, waiting for delivery', REVIEW: 'Needs review', REWARDED: 'Rewarded', REJECTED: 'Rejected', REVERSED: 'Reward taken back',
};

/** Referral settings (amounts, qualifying order, yearly cap, link lifetime). */
export function ReferralSettingsForm({ config, onSaved }: { config: PlatformConfig; onSaved: () => void }) {
  const { can } = useAdmin();
  const s = referralSettings(config);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const disabled = !can('config:write');

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const paise = (k: string) => Math.round(Number(f.get(k)) * 100);
    const referrals: ReferralSettings = {
      enabled: f.get('refEnabled') === 'on',
      refereeDiscountInr: paise('refFriend'),
      referrerCreditInr: paise('refReward'),
      minQualifyingInr: paise('refMin'),
      maxPerYear: Number(f.get('refCap')),
      linkDays: Number(f.get('refDays')),
    };
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi('/admin/config', { method: 'PUT', body: { expectedVersion: config.version, referrals } });
      setMsg({ tone: 'success', text: 'Referral settings saved.' });
      onSaved();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">Referrals</h2>
      <form onSubmit={save} className="mt-4 space-y-4" data-testid="referral-settings">
        <Checkbox name="refEnabled" defaultChecked={s.enabled} disabled={disabled} label="Referrals are switched on (they also need RootsLocker Credit switched on)" />
        <div className="grid gap-4 md:grid-cols-3">
          <Input name="refFriend" label="Friend's discount on their first order (₹)" type="number" min={0} step={1} required defaultValue={String(s.refereeDiscountInr / 100)} disabled={disabled} />
          <Input name="refReward" label="Referrer's credit when it's delivered (₹)" type="number" min={0} step={1} required defaultValue={String(s.referrerCreditInr / 100)} disabled={disabled} />
          <Input name="refMin" label="Qualifying order: eligible fees of at least (₹)" type="number" min={0} step={1} required defaultValue={String(s.minQualifyingInr / 100)} disabled={disabled} />
          <Input name="refCap" label="Rewarded referrals per referrer in 12 months" type="number" min={1} step={1} required defaultValue={s.maxPerYear} disabled={disabled} hint="More go to the review queue." />
          <Input name="refDays" label="Referral link remembered for (days)" type="number" min={1} max={365} step={1} required defaultValue={s.linkDays} disabled={disabled} />
        </div>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {!disabled && <Button type="submit" loading={busy}>Save referral settings</Button>}
      </form>
    </Card>
  );
}

/** Every referral, with the review queue first; staff with rewards:adjust approve or reject those in review. */
export function ReferralList() {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<{ items: Row[]; counts: Record<string, number> }>('/admin/referrals');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (!data && loading) return <Loading />;
  if (!data) return <ErrorState error={error} onRetry={reload} />;
  const rows = [...data.items].sort((a, b) => Number(b.status === 'REVIEW') - Number(a.status === 'REVIEW'));

  async function decide(r: Row, decision: 'APPROVE' | 'REJECT') {
    const note = decision === 'REJECT' ? prompt('Reason for rejecting (for the record):') ?? undefined : undefined;
    if (decision === 'REJECT' && !note) return;
    setMsg(undefined);
    try {
      await adminApi(`/admin/referrals/${r.referredId}/review`, { body: { decision, ...(note ? { note } : {}) } });
      setMsg({ tone: 'success', text: decision === 'APPROVE' ? 'Approved: the referrer has their credit.' : 'Rejected.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  const c = data.counts;
  return (
    <Card>
      <h2 className="font-bold">Referral list</h2>
      <p className="mt-1 text-sm text-charcoal-700" data-testid="referral-counts">
        {data.items.length} referrals · {c.REWARDED ?? 0} rewarded · {(c.PENDING ?? 0) + (c.QUALIFIED ?? 0)} waiting · {c.REVIEW ?? 0} to review · {(c.REJECTED ?? 0) + (c.REVERSED ?? 0)} rejected or reversed
      </p>
      {msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {rows.length > 0 && (
        <div className="mt-4"><DataTable head={['Date', 'Referrer', 'Friend', 'Code', 'Status', 'Order', '']}>
          {rows.slice(0, 300).map((r) => (
            <tr key={r.id}>
              <Td>{date(r.createdAt)}</Td>
              <Td><AdminLink href={`/admin/customers/view/?id=${r.referrerId}`}>{r.referrerName ?? r.referrerId}</AdminLink></Td>
              <Td><AdminLink href={`/admin/customers/view/?id=${r.referredId}`}>{r.referredName ?? r.referredId}</AdminLink></Td>
              <Td><code>{r.code}</code></Td>
              <Td>{STATUS[r.status]}{r.reason && <span className="block text-xs text-charcoal-600">{r.reason}</span>}</Td>
              <Td>{r.orderNumber ?? '–'}</Td>
              <Td>
                {r.status === 'REVIEW' && can('rewards:adjust') && (
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => void decide(r, 'APPROVE')}>Approve</Button>
                    <Button variant="ghost" onClick={() => void decide(r, 'REJECT')}>Reject</Button>
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </DataTable></div>
      )}
      <p className="mt-3 text-xs text-charcoal-600">The friend gets their discount at checkout; the referrer is paid in credit when the friend&apos;s qualifying order is delivered. Referrals reaching the yearly cap, or where both customers share a delivery address, wait here for a decision.</p>
    </Card>
  );
}
