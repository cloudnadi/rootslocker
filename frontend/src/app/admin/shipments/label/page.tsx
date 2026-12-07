'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { RequirePermission } from '@/components/admin/AdminShell';
import { ShippingLabel, type ShippingLabelData } from '@/components/admin/ShippingLabel';
import { AdminLink, useAdminApi } from '@/components/admin/common';
import { Alert, Button, ErrorState, Loading, PageHeader } from '@/components/ui';

/**
 * The A4 shipping label for a packed shipment, with a Print button. The label is also rendered straight under
 * <body> (`.rl-print-root`), so printing shows the label alone on one A4 page, without the admin menus.
 */
const noSubscribe = () => () => {};

function LabelPage() {
  const id = useSearchParams().get('id');
  const { data: label, error, loading, reload } = useAdminApi<ShippingLabelData>(id ? `/admin/shipments/${id}/label` : null);
  // <body> in the browser, nothing while the static page is built.
  const body = useSyncExternalStore(noSubscribe, () => document.body, () => null);
  if (loading) return <Loading />;
  if (error || !label) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title={`Shipping label · ${label.shipmentNumber}`}
        intro="A4, portrait. In the print dialog choose A4 paper, no margins (or 100% scale), and turn off headers and footers."
        actions={<div className="flex gap-2"><AdminLink href={`/admin/shipments/view/?id=${id}`}>Back to shipment</AdminLink><Button onClick={() => window.print()} disabled={!label.fromConfigured}>Print label</Button></div>}
      />
      {!label.fromConfigured && <div className="mb-4"><Alert tone="error">The hub address is still the placeholder. Set it in Admin → Configuration before printing labels.</Alert></div>}
      <div className="overflow-x-auto pb-6">
        <div className="w-fit shadow-lg"><ShippingLabel label={label} /></div>
      </div>
      {body && createPortal(<div className="rl-print-root"><ShippingLabel label={label} /></div>, body)}
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="shipments:read"><Suspense fallback={<Loading />}><LabelPage /></Suspense></RequirePermission>;
}
