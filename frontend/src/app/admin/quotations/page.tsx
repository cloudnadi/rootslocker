'use client';

import { QUOTATION_STATUSES, type Quotation } from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList, adminApi } from '@/components/admin/common';
import { quotationHref, quotationSubjectHref } from '@/components/admin/quotation-links';
import { QuotationPdfButton, listOffersPdf } from '@/components/admin/QuotationPdfButton';
import { Button, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inCurrency, inr } from '@/lib/format';

function QuotationList() {
  const { can } = useAdmin();
  return (
    <>
      <PageHeader title={t('admin.nav.quotations')} />
      <StatusFilteredList<Quotation>
        basePath="/admin/quotations"
        statuses={QUOTATION_STATUSES}
        statusEntity="quotation"
        head={['Quotation', 'Subject', t('common.status'), 'Total (INR)', 'Customer total', 'Valid until', '']}
        row={(q) => (
          <>
            <Td><AdminLink href={quotationHref(q.id)}>{q.quotationNumber}</AdminLink></Td>
            <Td>{quotationSubjectHref(q) ? <AdminLink href={quotationSubjectHref(q)!}>{t(`quotations.subject.${q.subjectType}`)}</AdminLink> : t(`quotations.subject.${q.subjectType}`)}</Td>
            <Td><StatusBadge entity="quotation" status={q.status} /></Td>
            <Td>{inr(q.totalBase)}</Td>
            <Td>{inCurrency(q.totalDisplay, q.displayCurrency)}</Td>
            <Td>{date(q.validUntil)}</Td>
            <Td>
              {listOffersPdf(q) && <QuotationPdfButton id={q.id} quotationNumber={q.quotationNumber} />}
              {['DRAFT', 'SENT'].includes(q.status) && <Button variant="ghost" onClick={async () => { if (confirm('Cancel this quotation?')) { await adminApi(`/admin/quotations/${q.id}/cancel`, { body: {} }); location.reload(); } }}>{t('common.cancel')}</Button>}
              {q.status === 'CANCELLED' && can('records:delete') && <AdminLink href={quotationHref(q.id)}>Delete</AdminLink>}
            </Td>
          </>
        )}
      />
    </>
  );
}

export default function AdminQuotations() {
  return <RequirePermission permission="quotations:write"><QuotationList /></RequirePermission>;
}
