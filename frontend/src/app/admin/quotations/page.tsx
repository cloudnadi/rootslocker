'use client';

import { QUOTATION_STATUSES, type Quotation } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList, adminApi } from '@/components/admin/common';
import { Button, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inCurrency, inr } from '@/lib/format';

export default function AdminQuotations() {
  return (
    <RequirePermission permission="quotations:write">
      <PageHeader title={t('admin.nav.quotations')} />
      <StatusFilteredList<Quotation>
        basePath="/admin/quotations"
        statuses={QUOTATION_STATUSES}
        statusEntity="quotation"
        head={['Quotation', 'Subject', t('common.status'), 'Total (INR)', 'Customer total', 'Valid until', '']}
        row={(q) => (
          <>
            <Td>{q.quotationNumber}</Td>
            <Td><AdminLink href={q.subjectType === 'SHIPMENT' ? `/admin/shipments/view/?id=${q.subjectId}` : `/admin/shopping-requests/view/?id=${q.subjectId}`}>{t(`quotations.subject.${q.subjectType}`)}</AdminLink></Td>
            <Td><StatusBadge entity="quotation" status={q.status} /></Td>
            <Td>{inr(q.totalBase)}</Td>
            <Td>{inCurrency(q.totalDisplay, q.displayCurrency)}</Td>
            <Td>{date(q.validUntil)}</Td>
            <Td>{['DRAFT', 'SENT'].includes(q.status) && <Button variant="ghost" onClick={async () => { if (confirm('Cancel this quotation?')) { await adminApi(`/admin/quotations/${q.id}/cancel`, { body: {} }); location.reload(); } }}>{t('common.cancel')}</Button>}</Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
