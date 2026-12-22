'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Input, Textarea } from '@/components/ui';
import { date } from '@/lib/format';

interface ShipmentPreview {
  items: { id: string; productName: string; status: string; returnsToLocker: boolean }[];
  missingItemIds: string[];
  trackingEvents: number;
  quotations: { quotationNumber: string; status: string }[];
  notificationIds: string[];
  blockers: string[];
}

interface ItemPreview {
  siblings: { id: string; productName: string; status: string; createdAt: string }[];
  requestNumber?: string;
  requestStatus?: string;
  notificationIds: string[];
  filesLeftInStorage: number;
  warnings: string[];
  blockers: string[];
}

interface QuotationPreview {
  notificationIds: string[];
  blockers: string[];
}

type Preview = ShipmentPreview | ItemPreview | QuotationPreview;

type Props =
  | { kind: 'shipment'; id: string; shipmentNumber: string }
  | { kind: 'item'; id: string; productName: string; lockerId: string }
  | { kind: 'quotation'; id: string; quotationNumber: string };

function describe(props: Props) {
  switch (props.kind) {
    case 'shipment':
      return {
        base: `/admin/shipments/${props.id}`, confirmWord: props.shipmentNumber, title: 'Delete this shipment request', after: '/admin/shipments/',
        intro: 'Only for a request created by mistake, such as a second request for the same order. Its items go back to the locker. Use Cancel for a real request the customer no longer wants.',
      };
    case 'item':
      return {
        base: `/admin/locker-items/${props.id}`, confirmWord: 'DELETE', title: 'Delete this package', after: `/admin/lockers/view/?id=${encodeURIComponent(props.lockerId)}`,
        intro: 'Only for a package registered by mistake, such as one registered twice.',
      };
    case 'quotation':
      return {
        base: `/admin/quotations/${props.id}`, confirmWord: props.quotationNumber, title: 'Delete this quotation', after: '/admin/quotations/',
        intro: 'This quotation is cancelled. Deleting it removes it from the quotations list and from the customer\'s account.',
      };
  }
}

/**
 * Super Admin only (`records:delete`): delete a shipment request or package created by mistake, or a cancelled quotation. Shows what would be
 * removed (the same preview as the records:delete script), the reasons it is refused if any, and needs a reason and a
 * typed confirmation. The API applies the same checks again.
 */
export function DeleteRecordPanel(props: Props) {
  const router = useRouter();
  const { base, confirmWord, title, intro, after } = describe(props);
  const [preview, setPreview] = useState<Preview>();
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function open() {
    setBusy(true);
    setError(undefined);
    try {
      setPreview(await adminApi<Preview>(`${base}/deletion-preview`));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(undefined);
    try {
      await adminApi(`${base}/delete`, { body: { reason, confirm } });
      router.push(after);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (!preview) {
    return (
      <Card>
        <h2 className="mb-2 font-bold">{title}</h2>
        <p className="mb-3 text-sm text-charcoal-600">
          {intro}
        </p>
        {error && <div className="mb-3"><Alert tone="error">{error}</Alert></div>}
        <Button variant="secondary" onClick={open} loading={busy}>Check what would be deleted</Button>
      </Card>
    );
  }

  const blocked = preview.blockers.length > 0;
  return (
    <Card>
      <h2 className="mb-3 font-bold">{title}</h2>
      {'trackingEvents' in preview ? (
        <div className="space-y-2 text-sm">
          <p><b>{preview.items.filter((i) => i.returnsToLocker).length}</b> item(s) go back to the locker as Stored:</p>
          <ul className="list-disc pl-5">{preview.items.map((i) => <li key={i.id}>{i.productName}{!i.returnsToLocker && ' (left as is)'}</li>)}</ul>
          <p>Also deleted: {preview.trackingEvents} tracking event(s), {preview.quotations.length} quotation(s){preview.quotations.length > 0 && ` (${preview.quotations.map((q) => `${q.quotationNumber} ${q.status}`).join(', ')})`}, {preview.notificationIds.length} customer notification(s).</p>
        </div>
      ) : 'siblings' in preview ? (
        <div className="space-y-2 text-sm">
          {preview.requestNumber && <p>Personal Shopper request {preview.requestNumber}{preview.requestStatus && ` (${preview.requestStatus})`}.</p>}
          {preview.siblings.length > 0 && (
            <>
              <p>Other package(s) for the same request line, which stay:</p>
              <ul className="list-disc pl-5">{preview.siblings.map((o) => <li key={o.id}>{o.productName} · {o.status} · added {date(o.createdAt, true)} <span className="text-xs text-charcoal-600">({o.id})</span></li>)}</ul>
            </>
          )}
          <p>Also deleted: {preview.notificationIds.length} customer notification(s).{preview.filesLeftInStorage > 0 && ` ${preview.filesLeftInStorage} uploaded file(s) stay in storage.`}</p>
          {preview.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
        </div>
      ) : (
        <p className="text-sm">The quotation is removed for staff and for the customer. Also deleted: {preview.notificationIds.length} customer notification(s).</p>
      )}
      <div className="mt-4 space-y-3">
        {blocked ? (
          <Alert tone="error" title="This cannot be deleted">
            <ul className="list-disc pl-5">{preview.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          </Alert>
        ) : (
          <>
            <Alert tone="warning">This cannot be undone. The full record is kept in the audit log with your name and reason.</Alert>
            <Textarea label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} />
            <Input label={`Type ${confirmWord} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </>
        )}
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex gap-2">
          {!blocked && (
            <Button variant="danger" onClick={remove} loading={busy} disabled={reason.trim().length < 3 || confirm.trim().toUpperCase() !== confirmWord.toUpperCase()}>
              Delete permanently
            </Button>
          )}
          <Button variant="ghost" onClick={() => { setPreview(undefined); setReason(''); setConfirm(''); setError(undefined); }}>Close</Button>
        </div>
      </div>
    </Card>
  );
}
