import { describe, expect, it } from 'vitest';
import { SHIPMENT_STATUSES } from '../statuses';
import { SHIPPED_SHIPMENT_STATUSES, isReadyToShip, itemDisplay } from '../item-display';
import { LOCKER_ITEM_NEXT_ACTION, SHIPMENT_NEXT_ACTION } from '../workflows';

const shipment = (status: (typeof SHIPMENT_STATUSES)[number]) => ({ id: 'S1', shipmentNumber: 'SH-ABC123', status });

describe('itemDisplay', () => {
  it('a stored item in no shipment is ready to ship and says so', () => {
    const d = itemDisplay({ status: 'STORED' });
    expect(d).toMatchObject({ entity: 'lockerItem', status: 'STORED', group: 'ready' });
    expect(d.nextAction).toBe(LOCKER_ITEM_NEXT_ACTION.STORED);
    expect(isReadyToShip({ status: 'STORED' })).toBe(true);
  });

  it('items still arriving or being checked are in progress, not ready', () => {
    for (const status of ['EXPECTED', 'RECEIVED', 'INSPECTION_PENDING'] as const) expect(itemDisplay({ status }).group).toBe('progress');
  });

  it('an item in a shipment follows the shipment for every shipment status (the "Paid but still quoting" mismatch)', () => {
    for (const status of SHIPMENT_STATUSES.filter((s) => s !== 'CANCELLED')) {
      // The stored item status is stale (still CONSOLIDATION_REQUESTED), as it was for SH-JK6YYE.
      const d = itemDisplay({ status: 'CONSOLIDATION_REQUESTED', shipmentId: 'S1' }, shipment(status));
      expect(d.entity).toBe('shipment');
      expect(d.status).toBe(status);
      expect(d.nextAction).toBe(SHIPMENT_NEXT_ACTION[status]);
      expect(d.shipment).toMatchObject({ id: 'S1', shipmentNumber: 'SH-ABC123', status });
      expect(d.group).toBe(SHIPPED_SHIPMENT_STATUSES.includes(status) ? 'history' : 'progress');
    }
    expect(itemDisplay({ status: 'CONSOLIDATION_REQUESTED', shipmentId: 'S1' }, shipment('PAID')).nextAction.key).toBe('next.shipment.PAID');
  });

  it('an item in a shipment is never counted as ready, even if its own status says STORED', () => {
    expect(isReadyToShip({ status: 'STORED', shipmentId: 'S1' })).toBe(false);
    expect(isReadyToShip({ status: 'STORED', shipmentId: 'S1' }, shipment('PREPARING'))).toBe(false);
  });

  it('a cancelled shipment releases its items back to ready', () => {
    expect(itemDisplay({ status: 'STORED' }, shipment('CANCELLED')).group).toBe('ready');
    expect(itemDisplay({ status: 'STORED', shipmentId: 'S1' }, shipment('CANCELLED')).group).toBe('progress'); // link not cleared: never double-counted
  });

  it('shipped, delivered and archived items are history', () => {
    expect(itemDisplay({ status: 'SHIPPED' }).group).toBe('history');
    expect(itemDisplay({ status: 'ARCHIVED' }).group).toBe('history');
    expect(itemDisplay({ status: 'SHIPPED', shipmentId: 'S1' }, shipment('DELIVERED')).group).toBe('history');
  });

  it('ignores a shipment that is not the item\'s own', () => {
    expect(itemDisplay({ status: 'STORED', shipmentId: 'OTHER' }, shipment('PAID')).entity).toBe('lockerItem');
  });
});
