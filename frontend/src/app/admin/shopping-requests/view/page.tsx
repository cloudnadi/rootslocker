'use client';

import { SHOPPING_REQUEST_STATUSES, SHOPPING_REQUEST_TRANSITIONS, type AuditLogEntry, type Quotation, type ShoppingRequest, countryLabel } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminShipCheck } from '@/components/admin/AdminShipCheck';
import { QuotationBuilder } from '@/components/admin/QuotationBuilder';
import { AdminLink, JsonDiff, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, DataTable, DefinitionList, ErrorState, Input, LinkButton, Loading, PageHeader, Select, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inCurrency, money } from '@/lib/format';

type Detail = ShoppingRequest & {
  customer?: { userId: string; fullName: string; email: string; country: string; lockerId?: string; preferredCurrency: string };
  quotations: Quotation[];
  referenceImages: { itemId: string; url: string }[];
  audit: AuditLogEntry[];
};

function RequestAdmin() {
  const id = useSearchParams().get('id');
  const { can, userId } = useAdmin();
  const { data: r, error, loading, reload } = useAdminApi<Detail>(id ? `/admin/shopping-requests/${id}` : null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (loading) return <Loading />;
  if (error || !r) return <ErrorState error={error} onRetry={reload} />;
  const next = SHOPPING_REQUEST_TRANSITIONS[r.status];
  const canQuote = can('quotations:write') && ['REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED'].includes(r.status);

  async function update(body: Record<string, unknown>) {
    try {
      await adminApi(`/admin/shopping-requests/${r!.id}`, { method: 'PATCH', body: { expectedVersion: r!.version, ...body } });
      setMsg({ tone: 'success', text: 'Updated.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  const suggested = r.items.reduce((s, i) => s + (i.maxBudget?.currency === 'INR' ? i.maxBudget.amount : 0), 0);
  return (
    <>
      <PageHeader title={`Request ${r.requestNumber}`} intro={r.customer ? `${r.customer.fullName} · ${r.customer.email} · ${countryLabel(r.customer.country)}` : undefined} actions={<StatusBadge entity="shopping" status={r.status} />} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {r.customerNotes && <Alert title="Customer notes">{r.customerNotes}</Alert>}
          {r.items.map((i, idx) => (
            <Card key={i.id}>
              <h2 className="font-bold">{idx + 1}. {i.productName}</h2>
              <div className="mt-3">
                <DefinitionList rows={[
                  ['Link', i.productUrl ? <a className="break-all underline" href={i.productUrl} target="_blank" rel="noopener noreferrer nofollow">{i.productUrl}</a> : undefined],
                  ['Store', i.preferredStore], ['Qty', i.quantity], ['Size', i.size], ['Colour', i.color], ['Brand', i.brand],
                  ['Budget', money(i.maxBudget)], ['Origin', i.originRequirement], ['Notes', i.notes],
                  ['Purchase', i.purchase ? `${i.purchase.supplier} · ${money(i.purchase.unitPrice)} · ${i.purchase.supplierOrderRef ?? ''}` : undefined],
                ]} />
              </div>
              <AdminShipCheck check={i.shipCheck} base={`/admin/shopping-requests/${r.id}/items/${i.id}/ship-check`} canEdit={can('shopping:write')} onDone={() => void reload()} />
              <div className="mt-3 flex gap-2">
                {r.referenceImages.filter((x) => x.itemId === i.id).map((img) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <a key={img.url} href={img.url} target="_blank" rel="noopener noreferrer"><img src={img.url} alt="" className="h-20 w-20 rounded-lg object-cover" /></a>
                ))}
              </div>
              {can('shopping:write') && r.status === 'PURCHASE_IN_PROGRESS' && !i.purchase && (
                <form className="mt-4 grid gap-2 md:grid-cols-4 md:items-end" onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void update({ purchases: [{ itemId: i.id, supplier: f.get('supplier'), supplierOrderRef: f.get('ref') || undefined, unitPrice: { amount: Math.round(Number(f.get('price')) * 100), currency: 'INR' } }] });
                }}>
                  <Input name="supplier" label="Supplier" required />
                  <Input name="ref" label="Supplier order ref" optional />
                  <Input name="price" type="number" step="0.01" min={0} label="Unit price (₹)" required />
                  <Button type="submit" variant="secondary">Record purchase</Button>
                </form>
              )}
            </Card>
          ))}
          {canQuote && (
            <QuotationBuilder subjectType="SHOPPING_REQUEST" subjectId={r.id} defaultCurrency={r.customer?.preferredCurrency ?? 'INR'} suggestedProductInr={suggested || undefined} onDone={() => { setMsg({ tone: 'success', text: 'Quotation saved.' }); void reload(); }} />
          )}
        </div>
        <div className="space-y-4">
          {can('shopping:write') && (
            <Card>
              <h2 className="mb-3 font-bold">Workflow</h2>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void update({ status: f.get('status'), cancelledReason: f.get('reason') || undefined }); }}>
                <Select name="status" label="Move to" defaultValue={next[0]}>
                  {SHOPPING_REQUEST_STATUSES.filter((s) => next.includes(s)).map((s) => <option key={s} value={s}>{t(`status.shopping.${s}`)}</option>)}
                </Select>
                <Input name="reason" label="Reason (for cancellation)" optional />
                <Button type="submit" disabled={!next.length}>Update status</Button>
              </form>
              <Button variant="ghost" className="mt-3" onClick={() => update({ assignedAgentId: userId })}>Assign to me</Button>
              {['PURCHASED', 'PURCHASE_IN_PROGRESS'].includes(r.status) && r.customer?.lockerId && (
                <LinkButton variant="secondary" className="mt-3" href={`/admin/lockers/receive/?locker=${r.customer.lockerId}`}>Receive package</LinkButton>
              )}
            </Card>
          )}
          <Card>
            <h2 className="mb-3 font-bold">Quotations</h2>
            <ul className="space-y-2 text-sm">
              {r.quotations.map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-2">
                  <span>{q.quotationNumber}</span>
                  <StatusBadge entity="quotation" status={q.status} />
                  <span className="font-semibold">{inCurrency(q.totalDisplay, q.displayCurrency)}</span>
                  {q.status === 'DRAFT' && can('quotations:write') && <Button variant="secondary" onClick={async () => { await adminApi(`/admin/quotations/${q.id}/send`, { body: {} }); void reload(); }}>Send</Button>}
                </li>
              ))}
              {r.quotations.filter((q) => q.changeRequest).map((q) => <li key={`cr-${q.id}`}><Alert tone="warning" title="Customer requested changes">{q.changeRequest}</Alert></li>)}
            </ul>
          </Card>
          {r.customer && <AdminLink href={`/admin/customers/view/?id=${r.customer.userId}`}>Customer profile →</AdminLink>}
        </div>
      </div>
      <h2 className="mb-3 mt-8 font-bold">Audit trail</h2>
      <DataTable head={['When', 'Actor', 'Action', 'Before', 'After']}>
        {r.audit.map((a) => <tr key={a.id}><Td>{date(a.timestamp, true)}</Td><Td>{a.actorEmail ?? a.actorType}</Td><Td>{a.action}</Td><Td><JsonDiff value={a.previousValue} /></Td><Td><JsonDiff value={a.newValue} /></Td></tr>)}
      </DataTable>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="shopping:read"><Suspense fallback={<Loading />}><RequestAdmin /></Suspense></RequirePermission>;
}
