'use client';

import { CREDIT_CATEGORY_LABELS, type CreditLot, type RewardAccount, type RewardLedgerEntry } from '@rootslocker/shared';
import { useState } from 'react';
import { useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, DataTable, ErrorState, Input, Loading, Select, Td } from '@/components/ui';
import { date, inr } from '@/lib/format';

interface Data { account: RewardAccount; lots: CreditLot[]; ledger: RewardLedgerEntry[] }

const ADDS = new Set(['EARNED', 'RELEASED', 'RETURNED', 'MANUAL_ADJUSTMENT']);

/**
 * A customer's RootsLocker Credit on their admin page: balances, each grant and its expiry, the full ledger, and a
 * manual adjustment with a reason the customer sees (above the configured limit it needs the finance permission).
 */
export function CustomerCredit({ userId }: { userId: string }) {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<Data>(`/admin/customers/${userId}/rewards`);
  const [direction, setDirection] = useState<'ADD' | 'REMOVE'>('ADD');
  const [category, setCategory] = useState<'SERVICE_RECOVERY' | 'PROMOTIONAL'>('SERVICE_RECOVERY');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();

  if (!data && loading) return <Loading />;
  if (!data) return <ErrorState error={error} onRetry={reload} />;
  const a = data.account;

  async function adjust(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi(`/admin/customers/${userId}/rewards/adjustments`, { body: { direction, category, amountInr: Math.round(Number(amount) * 100), reason } });
      setMsg({ tone: 'success', text: direction === 'ADD' ? 'Credit added. The customer has been told.' : 'Credit removed.' });
      setAmount('');
      setReason('');
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">RootsLocker Credit</h2>
      <p className="mt-1 text-sm" data-testid="customer-credit">
        <strong>{inr(a.availableInr)}</strong> available · {inr(a.pendingInr)} pending · {inr(a.reservedInr)} on unpaid orders · {inr(a.lifetimeEarnedInr)} issued in total
      </p>
      {data.lots.length > 0 && (
        <div className="mt-4"><DataTable head={['Credit', 'Kind', 'Left', 'Status', 'Expires']}>
          {data.lots.map((l) => (
            <tr key={l.lotId}><Td>{l.description}</Td><Td>{CREDIT_CATEGORY_LABELS[l.category]}</Td><Td>{inr(l.remainingInr)} of {inr(l.amountInr)}</Td><Td>{l.status.toLowerCase()}</Td><Td>{l.expiresAt ? date(l.expiresAt) : '–'}</Td></tr>
          ))}
        </DataTable></div>
      )}
      {data.ledger.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold">Ledger ({data.ledger.length})</summary>
          <div className="mt-2"><DataTable head={['When', 'Movement', 'Amount', 'Detail', 'By']}>
            {data.ledger.map((e) => (
              <tr key={e.id}><Td>{date(e.createdAt, true)}</Td><Td>{e.type}</Td><Td>{ADDS.has(e.type) ? '+' : e.type === 'EARNED_PENDING' ? '' : '−'}{inr(e.amountInr)}</Td><Td>{e.description}</Td><Td>{e.actorId}</Td></tr>
            ))}
          </DataTable></div>
        </details>
      )}
      {can('rewards:adjust') && (
        <form onSubmit={adjust} className="mt-5 grid gap-3 md:grid-cols-4" data-testid="credit-adjust">
          <Select label="Adjustment" value={direction} onChange={(e) => setDirection(e.target.value as 'ADD' | 'REMOVE')}>
            <option value="ADD">Add credit</option>
            <option value="REMOVE">Remove credit</option>
          </Select>
          <Select label="Kind" value={category} onChange={(e) => setCategory(e.target.value as 'SERVICE_RECOVERY' | 'PROMOTIONAL')}>
            <option value="SERVICE_RECOVERY">{CREDIT_CATEGORY_LABELS.SERVICE_RECOVERY} (instead of cash)</option>
            <option value="PROMOTIONAL">{CREDIT_CATEGORY_LABELS.PROMOTIONAL}</option>
          </Select>
          <Input label="Amount (₹)" type="number" min={1} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Input label="Reason (the customer sees it)" required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="md:col-span-4"><Button type="submit" variant="secondary" loading={busy}>Save adjustment</Button></div>
        </form>
      )}
      {msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
    </Card>
  );
}
