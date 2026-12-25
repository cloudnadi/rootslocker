'use client';

import { WALK_IN_PAYMENT_LABELS, WALK_IN_PAYMENT_METHODS, type Quotation } from '@rootslocker/shared';
import { useState } from 'react';
import { useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, Input, Select, Textarea } from '@/components/ui';
import { inr } from '@/lib/format';

interface Preview {
  totalInr: number;
  discountInr: number;
  payableInr: number;
  applied?: { label: string; automatic: boolean };
  codeStatus?: { ok: boolean; message?: string };
  hasBillingAddress: boolean;
}

type PaymentChoice = 'RECEIVED' | 'BANK_TRANSFER' | 'ONLINE';

const DONE: Record<PaymentChoice, string> = {
  RECEIVED: 'Quotation approved and payment recorded. The customer has been told.',
  BANK_TRANSFER: 'Quotation approved. The payment is waiting in Payments: record it there once the money is confirmed.',
  ONLINE: 'Quotation approved. The customer has been asked to pay online.',
};

/**
 * Approve a sent quotation for a customer who agreed, or already paid, outside the website. Shows what the order comes
 * to first (an automatic offer may lower it), so the amount can be checked against the money received.
 */
export function ApproveOnBehalfPanel({ quotation: q, expired, onApproved }: { quotation: Quotation; expired: boolean; onApproved: (message: string) => void }) {
  const { can } = useAdmin();
  const canRecord = can('payments:write');
  const [preview, setPreview] = useState<Preview>();
  const [code, setCode] = useState('');
  /** The code and offer choice the amounts shown were worked out with: these are what gets approved. */
  const [checked, setChecked] = useState<{ offerCode?: string; applyOffers: boolean }>({ applyOffers: true });
  const [payment, setPayment] = useState<PaymentChoice>(canRecord ? 'RECEIVED' : 'BANK_TRANSFER');
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function check(offerCode: string, applyOffers: boolean) {
    setBusy(true);
    setError(undefined);
    setConfirmed(false);
    try {
      const choice = { ...(offerCode.trim() && applyOffers ? { offerCode: offerCode.trim() } : {}), applyOffers };
      const p = await adminApi<Preview>(`/admin/quotations/${q.id}/approval-preview`, { body: choice });
      // A code that does not apply is not sent with the approval; its message says why.
      setChecked(p.codeStatus && !p.codeStatus.ok ? { applyOffers } : choice);
      setPreview(p);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    setError(undefined);
    try {
      await adminApi(`/admin/quotations/${q.id}/approve-on-behalf`, {
        body: {
          confirm: true, reason, expectedTotal: q.totalDisplay, expectedDiscountInr: preview!.discountInr, payment, ...checked,
          ...(payment === 'RECEIVED' ? { method, ...(reference.trim() ? { reference: reference.trim() } : {}) } : {}),
        },
      });
      onApproved(DONE[payment]);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const intro = 'For a customer who agreed or paid us directly, without approving it in their account.';
  if (!preview) {
    return (
      <Card>
        <h2 className="mb-2 font-bold">Approve for the customer</h2>
        <p className="mb-3 text-sm text-charcoal-600">{intro}</p>
        {error && <div className="mb-3"><Alert tone="error">{error}</Alert></div>}
        <Button variant="secondary" onClick={() => void check('', true)} loading={busy}>Approve for the customer</Button>
      </Card>
    );
  }

  const ready = confirmed && reason.trim().length > 0 && (payment !== 'RECEIVED' || method !== '');
  return (
    <Card>
      <h2 className="mb-2 font-bold">Approve for the customer</h2>
      <p className="mb-3 text-sm text-charcoal-600">{intro}</p>
      <div className="space-y-4">
        {expired && <Alert tone="warning">This quotation is past its valid-until date. Approve it only if you still accept this price.</Alert>}
        <dl className="space-y-1 text-sm" data-testid="on-behalf-amounts">
          <div className="flex justify-between gap-3"><dt>Quotation total</dt><dd className="tabular-nums">{inr(preview.totalInr)}</dd></div>
          {preview.applied && (
            <div className="flex justify-between gap-3"><dt>{preview.applied.label}</dt><dd className="tabular-nums">−{inr(preview.totalInr - preview.payableInr)}</dd></div>
          )}
          <div className="flex justify-between gap-3 border-t border-charcoal-900/10 pt-1 font-semibold"><dt>Customer pays</dt><dd className="tabular-nums">{inr(preview.payableInr)}</dd></div>
        </dl>
        {!preview.hasBillingAddress ? (
          <Alert tone="error">This customer has no billing address, which the invoice needs. <AdminLink href={`/admin/customers/view/?id=${q.userId}`}>Add it on the customer page</AdminLink> first.</Alert>
        ) : (
          <>
            {(preview.applied || !checked.applyOffers) && (
              <Checkbox label="Full price: the customer pays the quotation total, with no discount" checked={!checked.applyOffers} disabled={busy} onChange={(e) => void check(code, !e.target.checked)} />
            )}
            {checked.applyOffers && (
              <div className="flex items-end gap-2">
                <div className="flex-1"><Input label="Discount code" optional value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} autoComplete="off" /></div>
                <Button variant="ghost" onClick={() => void check(code, true)} disabled={busy}>Apply</Button>
              </div>
            )}
            {preview.codeStatus && !preview.codeStatus.ok && <Alert tone="warning">{preview.codeStatus.message}</Alert>}
            <Select label="Payment" value={payment} onChange={(e) => { setPayment(e.target.value as PaymentChoice); setConfirmed(false); }}>
              {canRecord && <option value="RECEIVED">Already received</option>}
              <option value="BANK_TRANSFER">Paid directly, not confirmed yet</option>
              <option value="ONLINE">Customer will pay online</option>
            </Select>
            {payment === 'BANK_TRANSFER' && <p className="text-xs text-charcoal-600">Finance records it in Payments once the money is confirmed.</p>}
            {payment === 'RECEIVED' && (
              <>
                <Select label="How they paid" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="">Choose…</option>
                  {WALK_IN_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{WALK_IN_PAYMENT_LABELS[m]}</option>)}
                </Select>
                <Input label="Payment reference" optional value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} autoComplete="off" />
              </>
            )}
            <Textarea label="How the customer agreed" hint="Kept in the history, for example: confirmed on WhatsApp on 24 Dec." value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} />
            <Checkbox
              label={payment === 'RECEIVED' ? `The customer agreed to this quotation and we have received ${inr(preview.payableInr)}` : 'The customer agreed to this quotation'}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
          </>
        )}
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          {preview.hasBillingAddress && (
            <Button onClick={() => void approve()} loading={busy} disabled={!ready}>{payment === 'RECEIVED' ? 'Approve and record payment' : 'Approve quotation'}</Button>
          )}
          <Button variant="ghost" onClick={() => { setPreview(undefined); setError(undefined); }}>Close</Button>
        </div>
      </div>
    </Card>
  );
}
