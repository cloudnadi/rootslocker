import type {
  GiftOrderStatus,
  LockerItemStatus,
  QuotationStatus,
  ShipmentStatus,
  ShoppingRequestStatus,
  TicketStatus,
  TrackingMilestone,
} from './statuses';

/**
 * Explicit state machines. Services must call `assertTransition` before changing a status so
 * that impossible jumps (e.g. DELIVERED → PACKED) are rejected server-side.
 */
type TransitionMap<S extends string> = Record<S, readonly S[]>;

export const LOCKER_ITEM_TRANSITIONS: TransitionMap<LockerItemStatus> = {
  EXPECTED: ['RECEIVED', 'ARCHIVED'],
  RECEIVED: ['INSPECTION_PENDING', 'STORED', 'ARCHIVED'],
  INSPECTION_PENDING: ['STORED', 'ARCHIVED'],
  STORED: ['CONSOLIDATION_REQUESTED', 'PACKED', 'ARCHIVED', 'INSPECTION_PENDING'],
  CONSOLIDATION_REQUESTED: ['STORED', 'PACKED'],
  PACKED: ['READY_TO_SHIP', 'STORED'],
  READY_TO_SHIP: ['SHIPPED', 'PACKED'],
  SHIPPED: ['ARCHIVED'],
  ARCHIVED: [],
};

export const SHOPPING_REQUEST_TRANSITIONS: TransitionMap<ShoppingRequestStatus> = {
  SUBMITTED: ['REVIEWING', 'CANCELLED'],
  REVIEWING: ['PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED', 'CANCELLED'],
  PRICE_VERIFICATION: ['CUSTOMER_APPROVAL_REQUIRED', 'REVIEWING', 'CANCELLED'],
  CUSTOMER_APPROVAL_REQUIRED: ['APPROVED', 'REVIEWING', 'PRICE_VERIFICATION', 'CANCELLED'],
  // Back to CUSTOMER_APPROVAL_REQUIRED only when staff reopen an approval whose payment never went through.
  APPROVED: ['PURCHASE_IN_PROGRESS', 'CUSTOMER_APPROVAL_REQUIRED', 'CANCELLED'],
  PURCHASE_IN_PROGRESS: ['PURCHASED', 'CANCELLED'],
  PURCHASED: ['RECEIVED'],
  RECEIVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const QUOTATION_TRANSITIONS: TransitionMap<QuotationStatus> = {
  DRAFT: ['SENT', 'CANCELLED'],
  SENT: ['APPROVED', 'CHANGES_REQUESTED', 'EXPIRED', 'SUPERSEDED', 'CANCELLED'],
  CHANGES_REQUESTED: ['SUPERSEDED', 'CANCELLED'],
  // Back to SENT only when staff reopen an approval whose payment never went through (the unpaid order is cancelled).
  APPROVED: ['SENT'],
  SUPERSEDED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export const SHIPMENT_TRANSITIONS: TransitionMap<ShipmentStatus> = {
  CONSOLIDATION_REQUESTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['QUOTATION_PENDING', 'CANCELLED'],
  QUOTATION_PENDING: ['PAYMENT_PENDING', 'PREPARING', 'CANCELLED'],
  PAYMENT_PENDING: ['PAID', 'QUOTATION_PENDING', 'CANCELLED'],
  PAID: ['PACKED'],
  PACKED: ['LABEL_CREATED'],
  LABEL_CREATED: ['PICKED_UP', 'EXCEPTION'],
  PICKED_UP: ['IN_TRANSIT', 'EXCEPTION'],
  IN_TRANSIT: ['CUSTOMS', 'OUT_FOR_DELIVERY', 'EXCEPTION'],
  CUSTOMS: ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'EXCEPTION'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'EXCEPTION'],
  EXCEPTION: ['IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const GIFT_ORDER_TRANSITIONS: TransitionMap<GiftOrderStatus> = {
  REQUESTED: ['QUOTATION_PENDING', 'PREPARING', 'CANCELLED'],
  QUOTATION_PENDING: ['QUOTATION_SENT', 'CANCELLED'],
  QUOTATION_SENT: ['PENDING_PAYMENT', 'QUOTATION_PENDING', 'CANCELLED'],
  // Back to QUOTATION_SENT only when staff reopen an approved quotation whose payment never went through.
  PENDING_PAYMENT: ['PAID', 'QUOTATION_SENT', 'CANCELLED'],
  PAID: ['PREPARING', 'CANCELLED'],
  PREPARING: ['PACKED', 'CANCELLED'],
  PACKED: ['DISPATCHED'],
  DISPATCHED: ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  IN_TRANSIT: ['OUT_FOR_DELIVERY', 'DELIVERED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const GIFT_ORDER_NEXT_ACTION: Record<GiftOrderStatus, NextAction> = {
  REQUESTED: { key: 'next.gift.REQUESTED', customerMustAct: false },
  QUOTATION_PENDING: { key: 'next.gift.QUOTATION_PENDING', customerMustAct: false },
  QUOTATION_SENT: { key: 'next.gift.QUOTATION_SENT', customerMustAct: true },
  PENDING_PAYMENT: { key: 'next.gift.PENDING_PAYMENT', customerMustAct: true },
  PAID: { key: 'next.gift.PAID', customerMustAct: false },
  PREPARING: { key: 'next.gift.PREPARING', customerMustAct: false },
  PACKED: { key: 'next.gift.PACKED', customerMustAct: false },
  DISPATCHED: { key: 'next.gift.DISPATCHED', customerMustAct: false },
  IN_TRANSIT: { key: 'next.gift.IN_TRANSIT', customerMustAct: false },
  OUT_FOR_DELIVERY: { key: 'next.gift.OUT_FOR_DELIVERY', customerMustAct: false },
  DELIVERED: { key: 'next.gift.DELIVERED', customerMustAct: false },
  CANCELLED: { key: 'next.gift.CANCELLED', customerMustAct: false },
};

export const TICKET_TRANSITIONS: TransitionMap<TicketStatus> = {
  OPEN: ['ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED', 'ASSIGNED'],
  WAITING_FOR_CUSTOMER: ['IN_PROGRESS', 'RESOLVED', 'CLOSED', 'OPEN'],
  RESOLVED: ['CLOSED', 'OPEN'],
  CLOSED: ['OPEN'],
};

export function canTransition<S extends string>(map: TransitionMap<S>, from: S, to: S): boolean {
  return from === to || (map[from] ?? []).includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(
    public readonly entity: string,
    public readonly from: string,
    public readonly to: string,
  ) {
    super(`${entity}: cannot change status from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition<S extends string>(entity: string, map: TransitionMap<S>, from: S, to: S): void {
  if (!canTransition(map, from, to)) throw new InvalidTransitionError(entity, from, to);
}

/**
 * Statuses in which staff can print the shipping label: the parcel is packed and ready to ship, and it stays
 * printable until the carrier has picked it up (a reprint for a torn or smudged label).
 */
export const SHIPMENT_LABEL_STATUSES: readonly ShipmentStatus[] = ['PACKED', 'LABEL_CREATED', 'PICKED_UP'];

export const canPrintShipmentLabel = (status: ShipmentStatus) => SHIPMENT_LABEL_STATUSES.includes(status);

/** Maps shipment status to the tracking milestone it represents (for the customer timeline). */
export const SHIPMENT_STATUS_MILESTONE: Partial<Record<ShipmentStatus, TrackingMilestone>> = {
  CONSOLIDATION_REQUESTED: 'ORDER_CREATED',
  PAID: 'ITEMS_CONSOLIDATED',
  PACKED: 'PACKED',
  LABEL_CREATED: 'LABEL_CREATED',
  PICKED_UP: 'PICKED_UP',
  IN_TRANSIT: 'IN_TRANSIT',
  CUSTOMS: 'CUSTOMS',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
};

/**
 * "Status + Timeline + Next Action": every customer-visible status has a next-action key
 * (resolved via the translation dictionary) and says whether the customer must act.
 */
export interface NextAction {
  key: string;
  customerMustAct: boolean;
}

export const LOCKER_ITEM_NEXT_ACTION: Record<LockerItemStatus, NextAction> = {
  EXPECTED: { key: 'next.lockerItem.EXPECTED', customerMustAct: false },
  RECEIVED: { key: 'next.lockerItem.RECEIVED', customerMustAct: false },
  INSPECTION_PENDING: { key: 'next.lockerItem.INSPECTION_PENDING', customerMustAct: false },
  STORED: { key: 'next.lockerItem.STORED', customerMustAct: false }, // adding more items or requesting shipping is optional
  CONSOLIDATION_REQUESTED: { key: 'next.lockerItem.CONSOLIDATION_REQUESTED', customerMustAct: false },
  PACKED: { key: 'next.lockerItem.PACKED', customerMustAct: false },
  READY_TO_SHIP: { key: 'next.lockerItem.READY_TO_SHIP', customerMustAct: false },
  SHIPPED: { key: 'next.lockerItem.SHIPPED', customerMustAct: false },
  ARCHIVED: { key: 'next.lockerItem.ARCHIVED', customerMustAct: false },
};

export const SHOPPING_REQUEST_NEXT_ACTION: Record<ShoppingRequestStatus, NextAction> = {
  SUBMITTED: { key: 'next.shopping.SUBMITTED', customerMustAct: false },
  REVIEWING: { key: 'next.shopping.REVIEWING', customerMustAct: false },
  PRICE_VERIFICATION: { key: 'next.shopping.PRICE_VERIFICATION', customerMustAct: false },
  CUSTOMER_APPROVAL_REQUIRED: { key: 'next.shopping.CUSTOMER_APPROVAL_REQUIRED', customerMustAct: true },
  APPROVED: { key: 'next.shopping.APPROVED', customerMustAct: false },
  PURCHASE_IN_PROGRESS: { key: 'next.shopping.PURCHASE_IN_PROGRESS', customerMustAct: false },
  PURCHASED: { key: 'next.shopping.PURCHASED', customerMustAct: false },
  RECEIVED: { key: 'next.shopping.RECEIVED', customerMustAct: false }, // "request shipping when ready" is optional
  COMPLETED: { key: 'next.shopping.COMPLETED', customerMustAct: false },
  CANCELLED: { key: 'next.shopping.CANCELLED', customerMustAct: false },
};

export const SHIPMENT_NEXT_ACTION: Record<ShipmentStatus, NextAction> = {
  CONSOLIDATION_REQUESTED: { key: 'next.shipment.CONSOLIDATION_REQUESTED', customerMustAct: false },
  PREPARING: { key: 'next.shipment.PREPARING', customerMustAct: false },
  QUOTATION_PENDING: { key: 'next.shipment.QUOTATION_PENDING', customerMustAct: true },
  PAYMENT_PENDING: { key: 'next.shipment.PAYMENT_PENDING', customerMustAct: true },
  PAID: { key: 'next.shipment.PAID', customerMustAct: false },
  PACKED: { key: 'next.shipment.PACKED', customerMustAct: false },
  LABEL_CREATED: { key: 'next.shipment.LABEL_CREATED', customerMustAct: false },
  PICKED_UP: { key: 'next.shipment.PICKED_UP', customerMustAct: false },
  IN_TRANSIT: { key: 'next.shipment.IN_TRANSIT', customerMustAct: false },
  CUSTOMS: { key: 'next.shipment.CUSTOMS', customerMustAct: false },
  OUT_FOR_DELIVERY: { key: 'next.shipment.OUT_FOR_DELIVERY', customerMustAct: false },
  DELIVERED: { key: 'next.shipment.DELIVERED', customerMustAct: false },
  EXCEPTION: { key: 'next.shipment.EXCEPTION', customerMustAct: false },
  CANCELLED: { key: 'next.shipment.CANCELLED', customerMustAct: false },
};
