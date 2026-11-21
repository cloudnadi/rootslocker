import type { LockerItem, Shipment } from './types';
import type { ShipmentStatus } from './statuses';
import { LOCKER_ITEM_NEXT_ACTION, SHIPMENT_NEXT_ACTION, type NextAction } from './workflows';

/**
 * One place that decides what a customer sees for a locker item: its status, the "what happens
 * next" message and which list it belongs to. An item that is part of a shipment follows that
 * shipment (the shipment is the thing that is moving), so the locker, the item page, the shipment
 * page and the dashboard can never disagree. Backend and frontend both use this.
 */

/** Shipment statuses from which the parcel is with the carrier or delivered: the item is history. */
export const SHIPPED_SHIPMENT_STATUSES: readonly ShipmentStatus[] = ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED', 'EXCEPTION'];

/**
 * ready    — in the locker, not in a shipment: can be selected for shipping.
 * progress — expected, being checked in, or part of a shipment that has not left yet.
 * history  — shipped, delivered or archived.
 */
export type ItemGroup = 'ready' | 'progress' | 'history';

export interface ItemDisplay {
  /** Which status dictionary `status` belongs to: `status.lockerItem.*` or `status.shipment.*`. */
  entity: 'lockerItem' | 'shipment';
  status: string;
  nextAction: NextAction;
  group: ItemGroup;
  /** The shipment the item is in, when it follows one. */
  shipment?: { id: string; shipmentNumber: string; status: ShipmentStatus; /** Items in the shipment: one item is not a "consolidation". */ itemCount?: number };
}

export function itemDisplay(item: Pick<LockerItem, 'status' | 'shipmentId'>, shipment?: Pick<Shipment, 'id' | 'shipmentNumber' | 'status'> & { itemIds?: string[] }): ItemDisplay {
  if (item.status === 'ARCHIVED') return { entity: 'lockerItem', status: item.status, nextAction: LOCKER_ITEM_NEXT_ACTION.ARCHIVED, group: 'history' };

  // Follow the shipment (a cancelled one has released its items back to the locker).
  if (shipment && item.shipmentId === shipment.id && shipment.status !== 'CANCELLED') {
    return {
      entity: 'shipment',
      status: shipment.status,
      nextAction: SHIPMENT_NEXT_ACTION[shipment.status],
      group: SHIPPED_SHIPMENT_STATUSES.includes(shipment.status) ? 'history' : 'progress',
      shipment: { id: shipment.id, shipmentNumber: shipment.shipmentNumber, status: shipment.status, ...(shipment.itemIds ? { itemCount: shipment.itemIds.length } : {}) },
    };
  }

  const group: ItemGroup =
    item.status === 'SHIPPED' ? 'history' : item.status === 'STORED' && !item.shipmentId ? 'ready' : 'progress';
  return { entity: 'lockerItem', status: item.status, nextAction: LOCKER_ITEM_NEXT_ACTION[item.status], group };
}

/** The same test everywhere: the locker's "Ready to ship" list, the dashboard count and the shipping request. */
export const isReadyToShip = (item: Pick<LockerItem, 'status' | 'shipmentId'>, shipment?: Pick<Shipment, 'id' | 'shipmentNumber' | 'status'>) =>
  itemDisplay(item, shipment).group === 'ready';

/** How many days before the end of free storage a locker item is flagged (matches the first reminder e-mail). */
export const STORAGE_WARNING_DAYS = 7;

export interface StorageWarning {
  /** 'soon': 2-7 days left; 'urgent': ends tomorrow or today; 'ended': the free period is over. */
  level: 'soon' | 'urgent' | 'ended';
  /** Whole calendar days (UTC) until the free period ends; 0 on the last day, negative once ended. */
  daysLeft: number;
}

const DAY_MS = 86_400_000;

/**
 * Warning for an item waiting in the locker whose free storage ends within `STORAGE_WARNING_DAYS` days (or already has).
 * `undefined` when there is no deadline or plenty of time left. Uses the same calendar-day count as the reminder job.
 */
export function storageWarning(deadline: string | undefined, now: Date = new Date()): StorageWarning | undefined {
  if (!deadline) return undefined;
  const end = new Date(deadline);
  if (Number.isNaN(end.getTime())) return undefined;
  const daysLeft = Math.floor(end.getTime() / DAY_MS) - Math.floor(now.getTime() / DAY_MS);
  if (end.getTime() < now.getTime()) return { level: 'ended', daysLeft: Math.min(daysLeft, -1) };
  if (daysLeft <= 1) return { level: 'urgent', daysLeft };
  if (daysLeft <= STORAGE_WARNING_DAYS) return { level: 'soon', daysLeft };
  return undefined;
}
