import type { Quotation } from '@rootslocker/shared';

/** The staff page of the shipment, shopping request or gift order a quotation is for (none for store orders). */
export function quotationSubjectHref(q: Pick<Quotation, 'subjectType' | 'subjectId'>): string | undefined {
  if (q.subjectType === 'SHIPMENT') return `/admin/shipments/view/?id=${q.subjectId}`;
  if (q.subjectType === 'SHOPPING_REQUEST') return `/admin/shopping-requests/view/?id=${q.subjectId}`;
  if (q.subjectType === 'GIFT_ORDER') return `/admin/gifts/view/?id=${q.subjectId}`;
  return undefined;
}

/** The staff page showing one quotation in full, in any status. */
export const quotationHref = (id: string) => `/admin/quotations/view/?id=${id}`;
