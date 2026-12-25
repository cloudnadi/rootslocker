'use client';

import type { Quotation } from '@rootslocker/shared';
import { useState } from 'react';
import { adminApi, errorText } from '@/components/admin/common';
import { Button } from '@/components/ui';
import { downloadBase64 } from '@/lib/download';

/**
 * Whether a list offers the PDF. A cancelled quotation may never have been sent, which only its own page knows, so
 * lists leave it out.
 */
export const listOffersPdf = (q: Pick<Quotation, 'status'>) => q.status !== 'DRAFT' && q.status !== 'CANCELLED';

/** Downloads a quotation as the PDF of what the customer was sent. */
export function QuotationPdfButton({ id, quotationNumber, label = 'PDF' }: { id: string; quotationNumber: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function download() {
    setBusy(true);
    setError(undefined);
    try {
      downloadBase64(await adminApi<{ filename: string; contentType: string; contentBase64: string }>(`/admin/quotations/${id}/pdf`));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" loading={busy} onClick={() => void download()} aria-label={`${label === 'PDF' ? 'Download' : label} ${quotationNumber}`}>{label}</Button>
      {error && <span role="alert" className="block text-xs text-red-700">{error}</span>}
    </>
  );
}
