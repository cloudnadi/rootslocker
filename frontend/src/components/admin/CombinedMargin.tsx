import type { CombinedCosting, CostingFigures } from '@rootslocker/shared';
import { AdminLink } from '@/components/admin/common';
import { Alert, DataTable, Stat, Td } from '@/components/ui';
import { inr } from '@/lib/format';

const pct = (f: CostingFigures) => (f.marginPercent === undefined ? '—' : `${f.marginPercent}%`);
const tone = (f: CostingFigures) => (f.marginInr < 0 ? 'font-semibold text-red-700' : '');

/** A shipment and the shopping requests in it as one margin, with a line for each. Staff only. */
export function CombinedMargin({ combined }: { combined: CombinedCosting }) {
  const { parts } = combined;
  const missing = parts.filter((p) => p.costMissing);
  const split = parts.filter((p) => p.otherShipments.length > 0);
  return (
    <>
      {missing.length > 0 && (
        <Alert tone="warning" title="Costs are missing">No cost is recorded for {missing.map((p) => p.jobNumber).join(', ')}, so the real margin is lower than shown.</Alert>
      )}
      {parts.length > 1 && (
        <section aria-label="Combined margin" className="space-y-3">
          <h3 className="text-sm font-semibold">Combined: this shipment and its shopping requests</h3>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="Combined income" value={inr(combined.incomeInr)} />
            <Stat label="Combined cost" value={inr(combined.costInr)} />
            <Stat label="Combined margin" value={inr(combined.marginInr)} />
            <Stat label="Combined margin %" value={pct(combined)} />
          </div>
          <DataTable head={['Order', 'Income', 'Cost', 'Margin', 'Margin %']}>
            {parts.map((p) => (
              <tr key={p.jobId}>
                <Td>{p.jobType === 'SHOPPING_REQUEST' ? <AdminLink href={`/admin/shopping-requests/view/?id=${p.jobId}`}>{p.jobNumber}</AdminLink> : `${p.jobNumber} (this shipment)`}</Td>
                <Td>{inr(p.incomeInr)}</Td>
                <Td>{p.costMissing ? <span className="text-charcoal-600">none recorded</span> : inr(p.costInr)}</Td>
                <Td className={tone(p)}>{inr(p.marginInr)}</Td>
                <Td className={tone(p)}>{pct(p)}</Td>
              </tr>
            ))}
          </DataTable>
          {split.map((p) => (
            <p key={p.jobId} className="text-xs text-charcoal-600">{p.jobNumber} is also in {p.otherShipments.map((s) => s.shipmentNumber).join(', ')} and is counted in full on each, so do not add these shipments&apos; margins together.</p>
          ))}
        </section>
      )}
    </>
  );
}
