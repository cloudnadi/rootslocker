import type { GiftOrder, LockerItem, Order, Shipment, ShoppingRequest } from './types';

/**
 * What is still in progress on a customer account, checked before it is deactivated. A customer cannot deactivate
 * their own account while any of this is open (it would strand parcels or paid orders on an account nobody can sign in
 * to); staff can, and see the same list as a warning first. Credit and history are kept either way.
 */
export const OPEN_SHIPMENT_STATUSES: readonly Shipment['status'][] = [
  'CONSOLIDATION_REQUESTED', 'PREPARING', 'QUOTATION_PENDING', 'PAYMENT_PENDING', 'PAID', 'PACKED', 'LABEL_CREATED',
  'PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'EXCEPTION',
];
/** Packages expected at, or held in, the locker (not yet shipped out or archived). */
export const OPEN_LOCKER_ITEM_STATUSES: readonly LockerItem['status'][] = [
  'EXPECTED', 'RECEIVED', 'INSPECTION_PENDING', 'STORED', 'CONSOLIDATION_REQUESTED', 'PACKED', 'READY_TO_SHIP',
];
export const OPEN_ORDER_STATUSES: readonly Order['status'][] = ['PENDING_PAYMENT', 'PAID', 'FULFILLING'];
export const OPEN_SHOPPING_REQUEST_STATUSES: readonly ShoppingRequest['status'][] = [
  'SUBMITTED', 'REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED', 'APPROVED', 'PURCHASE_IN_PROGRESS', 'PURCHASED', 'RECEIVED',
];
export const OPEN_GIFT_ORDER_STATUSES: readonly GiftOrder['status'][] = [
  'REQUESTED', 'QUOTATION_PENDING', 'QUOTATION_SENT', 'PENDING_PAYMENT', 'PAID', 'PREPARING', 'PACKED', 'DISPATCHED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY',
];

export interface OpenAccountItem {
  kind: 'SHIPMENT' | 'PACKAGE' | 'ORDER' | 'SHOPPING_REQUEST' | 'GIFT_ORDER';
  id: string;
  /** Shipment, order or request number, or the package's product name. */
  label: string;
  status: string;
}

export function openAccountItems(records: {
  shipments: Shipment[];
  items: LockerItem[];
  orders: Order[];
  requests: ShoppingRequest[];
  gifts: GiftOrder[];
}): OpenAccountItem[] {
  return [
    ...records.shipments.filter((s) => OPEN_SHIPMENT_STATUSES.includes(s.status)).map((s) => ({ kind: 'SHIPMENT' as const, id: s.id, label: s.shipmentNumber, status: s.status })),
    ...records.items.filter((i) => OPEN_LOCKER_ITEM_STATUSES.includes(i.status)).map((i) => ({ kind: 'PACKAGE' as const, id: i.id, label: i.productName, status: i.status })),
    ...records.orders.filter((o) => OPEN_ORDER_STATUSES.includes(o.status)).map((o) => ({ kind: 'ORDER' as const, id: o.id, label: o.orderNumber, status: o.status })),
    ...records.requests.filter((r) => OPEN_SHOPPING_REQUEST_STATUSES.includes(r.status)).map((r) => ({ kind: 'SHOPPING_REQUEST' as const, id: r.id, label: r.requestNumber, status: r.status })),
    ...records.gifts.filter((g) => OPEN_GIFT_ORDER_STATUSES.includes(g.status)).map((g) => ({ kind: 'GIFT_ORDER' as const, id: g.id, label: g.giftOrderNumber, status: g.status })),
  ];
}
