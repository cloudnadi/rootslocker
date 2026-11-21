'use client';

import type { TrackingEvent } from '@rootslocker/shared';
import { cx, shipmentStatusLabel } from '@/components/ui';
import { date } from '@/lib/format';

/**
 * One timeline per shipment: the latest event first, each step and its date shown once. Staff notes appear inline
 * under their step (the server only sends the ones marked visible to the customer). The wording for a one-item
 * shipment never mentions consolidation.
 */
export function ShipmentTimeline({ events, itemCount }: { events: TrackingEvent[]; itemCount: number }) {
  const seen = new Set<string>();
  const rows = events
    .filter((e) => {
      const key = `${e.status}|${e.description}|${e.occurredAt}`;
      return seen.has(key) ? false : (seen.add(key), true);
    })
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  return (
    <ol className="relative ml-3 border-l-2 border-charcoal-900/10" data-testid="shipment-timeline">
      {rows.map((e, n) => {
        // The automatic "Status updated to …" text only repeats the step name, so it is not shown.
        const note = e.description && !/^Status updated to /i.test(e.description) ? e.description : undefined;
        return (
          <li key={e.id} className="mb-5 ml-6 last:mb-0">
            <span className={cx('absolute -left-[9px] mt-1 h-4 w-4 rounded-full border-2', n === 0 ? 'border-accent-600 bg-accent-400' : 'border-charcoal-900 bg-navy-800')} aria-hidden="true" />
            <p className="text-sm font-semibold text-charcoal-900">
              {shipmentStatusLabel(e.status, itemCount)}
              {n === 0 && <span className="sr-only"> (latest)</span>}
            </p>
            {note && <p className="text-sm text-charcoal-700">{note}{e.location ? <span className="text-charcoal-600"> · {e.location}</span> : null}</p>}
            <time className="text-xs text-charcoal-600" dateTime={e.occurredAt}>{date(e.occurredAt, true)}</time>
          </li>
        );
      })}
    </ol>
  );
}
