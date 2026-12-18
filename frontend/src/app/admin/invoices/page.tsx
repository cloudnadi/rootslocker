'use client';

import type { Invoice } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { StatusFilteredList, adminApi, errorText } from '@/components/admin/common';
import { Alert, Badge, Button, LinkButton, PageHeader, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inr } from '@/lib/format';
import { downloadBase64 } from '@/lib/download';

const SUPPLY = { EXPORT: 'Export (LUT)', INTRA_STATE: 'CGST + SGST', INTER_STATE: 'IGST', MIXED: 'Per line' } as const;

export default function AdminInvoices() {
  const { can } = useAdmin();
  const [error, setError] = useState<string>();
  async function download(i: Invoice) {
    setError(undefined);
    try {
      const f = await adminApi<{ filename: string; contentType: string; contentBase64: string }>(`/admin/invoices/${i.id}/pdf`);
      downloadBase64(f);
    } catch (err) {
      setError(errorText(err));
    }
  }
  return (
    <RequirePermission permission="payments:read">
      <PageHeader title={t('admin.nav.invoices')} intro="GST tax invoices, issued automatically when a payment is marked paid, and walk-in invoices raised by staff. An issued invoice is never edited." actions={can('invoices:create_walk_in') ? <LinkButton href="/admin/invoices/walk-in/" variant="accent">{t('admin.nav.walkInInvoice')}</LinkButton> : undefined} />
      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}
      <StatusFilteredList<Invoice>
        basePath="/admin/invoices"
        head={['Invoice', 'Date', 'Customer', 'Supply', 'Taxable', 'GST', 'Total', '']}
        row={(i) => (
          <>
            <Td><span className="font-mono font-semibold">{i.invoiceNumber}</span></Td>
            <Td>{date(i.issuedAt)}</Td>
            <Td>{i.customer.name} {i.walkIn && <Badge>Walk-in</Badge>}<span className="block text-xs text-charcoal-600">{i.walkIn ? i.customer.phone : i.customer.country}</span></Td>
            <Td>{SUPPLY[i.supply]}</Td>
            <Td>{inr(i.totals.taxable)}</Td>
            <Td>{inr(i.totals.cgst + i.totals.sgst + i.totals.igst)}</Td>
            <Td>{inr(i.totals.total)}</Td>
            <Td><Button variant="secondary" onClick={() => void download(i)} aria-label={`Download ${i.invoiceNumber}`}>PDF</Button></Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
