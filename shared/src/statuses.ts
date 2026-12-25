/**
 * Canonical status values for every workflow. The UI must render these via the
 * translation dictionary (status.<entity>.<VALUE>) rather than showing raw codes.
 */

/** RootsLocker distinguishes four different business transaction types (see docs/architecture.md). */
export const TRANSACTION_TYPES = [
  'PERSONAL_SHOPPING', // RootsLocker purchases on behalf of the customer
  'CUSTOMER_PURCHASE', // customer buys directly from an Indian retailer, ships to their locker
  'STORE_ORDER', // RootsLocker sells its own/curated products
  'INTERNATIONAL_SHIPPING', // RootsLocker arranges shipment of eligible goods abroad
  'GIFT_HAMPER', // RootsLocker packs a hamper and delivers it to a recipient (in India or abroad)
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/**
 * SUSPENDED: staff restrict the account (the customer can still sign in and read, but not change anything).
 * DEACTIVATED: the account is switched off by the customer or by staff. Sign-in is disabled and nothing is deleted;
 * staff can reactivate it.
 */
export const USER_STATUSES = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const LOCKER_STATUSES = ['ACTIVE', 'SUSPENDED', 'CLOSED'] as const;
export type LockerStatus = (typeof LOCKER_STATUSES)[number];

export const LOCKER_ITEM_STATUSES = [
  'EXPECTED',
  'RECEIVED',
  'INSPECTION_PENDING',
  'STORED',
  'CONSOLIDATION_REQUESTED',
  'PACKED',
  'READY_TO_SHIP',
  'SHIPPED',
  'ARCHIVED',
] as const;
export type LockerItemStatus = (typeof LOCKER_ITEM_STATUSES)[number];

export const LOCKER_ITEM_SOURCES = ['CUSTOMER_REGISTERED', 'STAFF_REGISTERED', 'PERSONAL_SHOPPER', 'WAREHOUSE_RECEIVED'] as const;
export type LockerItemSource = (typeof LOCKER_ITEM_SOURCES)[number];

export const ITEM_CONDITIONS = ['GOOD', 'MINOR_DAMAGE', 'DAMAGED', 'NOT_INSPECTED'] as const;
export type ItemCondition = (typeof ITEM_CONDITIONS)[number];

export const PHOTO_KINDS = ['EXTERIOR', 'OPENED', 'PRODUCT', 'INVOICE'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export const SHOPPING_REQUEST_STATUSES = [
  'SUBMITTED',
  'REVIEWING',
  'PRICE_VERIFICATION',
  'CUSTOMER_APPROVAL_REQUIRED',
  'APPROVED',
  'PURCHASE_IN_PROGRESS',
  'PURCHASED',
  'RECEIVED',
  'COMPLETED',
  'CANCELLED',
] as const;
export type ShoppingRequestStatus = (typeof SHOPPING_REQUEST_STATUSES)[number];

/** How a shopping request was created. Requests without a source were created by the customer. */
export const SHOPPING_REQUEST_SOURCES = ['customer_portal', 'admin_created', 'customer_support'] as const;
export type ShoppingRequestSource = (typeof SHOPPING_REQUEST_SOURCES)[number];

/** How a shipment was requested. Shipments without a source were requested by the customer. */
export const SHIPMENT_SOURCES = ['customer_portal', 'admin_created'] as const;
export type ShipmentSource = (typeof SHIPMENT_SOURCES)[number];

export const QUOTATION_STATUSES = [
  'DRAFT',
  'SENT',
  'APPROVED',
  'CHANGES_REQUESTED',
  'SUPERSEDED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const QUOTATION_SUBJECTS = ['SHOPPING_REQUEST', 'SHIPMENT', 'STORE_ORDER', 'GIFT_ORDER'] as const;
export type QuotationSubject = (typeof QUOTATION_SUBJECTS)[number];

export const ORDER_STATUSES = ['PENDING_PAYMENT', 'PAID', 'FULFILLING', 'COMPLETED', 'CANCELLED', 'REFUNDED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ['PENDING', 'AUTHORIZED', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REFUND_STATUSES = ['REQUESTED', 'PROCESSED', 'FAILED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/**
 * A Shipment covers the whole outbound journey: consolidation request → quotation →
 * payment → packing → carrier hand-over → delivery.
 */
export const SHIPMENT_STATUSES = [
  'CONSOLIDATION_REQUESTED',
  'PREPARING',
  'QUOTATION_PENDING',
  'PAYMENT_PENDING',
  'PAID',
  'PACKED',
  'LABEL_CREATED',
  'PICKED_UP',
  'IN_TRANSIT',
  'CUSTOMS',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'EXCEPTION',
  'CANCELLED',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** Customer-facing tracking timeline milestones, in order. */
export const TRACKING_MILESTONES = [
  'ORDER_CREATED',
  'ITEMS_CONSOLIDATED',
  'PACKED',
  'LABEL_CREATED',
  'PICKED_UP',
  'IN_TRANSIT',
  'CUSTOMS',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;
export type TrackingMilestone = (typeof TRACKING_MILESTONES)[number];

export const TICKET_STATUSES = ['OPEN', 'ASSIGNED', 'WAITING_FOR_CUSTOMER', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_CATEGORIES = [
  'GENERAL',
  'SHOPPING_REQUEST',
  'PACKAGE_ISSUE',
  'MISSING_PACKAGE',
  'DAMAGED_PACKAGE',
  'SHIPPING_ISSUE',
  'PAYMENT_ISSUE',
  'REFUND_REQUEST',
  /** Website shipping-calculator quote requests. */
  'SHIPPING_QUOTE',
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const PRODUCT_KINDS = ['PRODUCT', 'HAMPER'] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const OCCASIONS = ['DIWALI', 'ONAM', 'HOLI', 'RAKSHA_BANDHAN', 'EID', 'CHRISTMAS', 'PONGAL', 'WEDDING', 'BIRTHDAY', 'CORPORATE', 'ANY'] as const;
export type Occasion = (typeof OCCASIONS)[number];

/**
 * Gift hamper delivery:
 *  - LOCAL: delivered to a recipient within India (priced at checkout: hamper + configured local delivery fee)
 *  - INTERNATIONAL: shipped to a recipient abroad — contains food, so eligibility is verified and
 *    shipping is QUOTED before the customer pays (never charged without an approved quotation)
 */
export const GIFT_DELIVERY_MODES = ['LOCAL', 'INTERNATIONAL'] as const;
export type GiftDeliveryMode = (typeof GIFT_DELIVERY_MODES)[number];

export const GIFT_ORDER_STATUSES = [
  'REQUESTED', // custom hamper request from a signed-in customer: awaiting RootsLocker's proposal and price
  'QUOTATION_PENDING', // international: awaiting RootsLocker's shipping quotation
  'QUOTATION_SENT', // international: customer must approve the quotation
  'PENDING_PAYMENT',
  'PAID',
  'PREPARING',
  'PACKED',
  'DISPATCHED',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type GiftOrderStatus = (typeof GIFT_ORDER_STATUSES)[number];

export const PRODUCT_STATUSES = ['DRAFT', 'PUBLISHED', 'HIDDEN', 'OUT_OF_STOCK'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const ADDRESS_TYPES = ['SHIPPING', 'BILLING', 'SAVED'] as const;
export type AddressType = (typeof ADDRESS_TYPES)[number];

export const NOTIFICATION_CHANNELS = ['EMAIL', 'IN_APP', 'SMS', 'WHATSAPP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_EVENTS = [
  'ACCOUNT_CREATED',
  'LOCKER_ACTIVATED',
  'PACKAGE_EXPECTED',
  'PICKUP_ARRANGED',
  'PACKAGE_RECEIVED',
  'PACKAGE_PHOTOGRAPHED',
  'PACKAGE_STORED',
  'STORAGE_PERIOD_APPROACHING',
  'STORAGE_PERIOD_ENDING_TOMORROW',
  'CUSTOMER_ACTION_REQUIRED',
  'QUOTATION_READY',
  'QUOTATION_APPROVED_BY_STAFF',
  'PAYMENT_SUCCESSFUL',
  'CONSOLIDATION_COMPLETED',
  'SHIPMENT_CREATED',
  'SHIPMENT_DISPATCHED',
  'CUSTOMS_UPDATE',
  'SHIPMENT_DELIVERED',
  'SUPPORT_REPLY',
  'GIFT_ORDER_RECEIVED',
  'GIFT_DISPATCHED',
  'GIFT_DELIVERED',
  'CREDIT_EARNED',
  'CREDIT_EXPIRING',
  'SHOPPING_REQUEST_REGISTERED',
  'SHOPPING_REQUEST_RECEIVED',
  'WELCOME_OFFER',
  'NEW_YEAR_OFFER',
  'ID_VERIFIED',
  'ID_REJECTED',
  'ID_EXPIRING',
  'ID_EXPIRED',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/** Product/item restriction flags. Multiple flags may apply at once. */
export const RESTRICTION_FLAGS = [
  'RESTRICTED',
  'NOT_INTERNATIONAL',
  'COUNTRY_RESTRICTED',
  'FOOD',
  'PERISHABLE',
  'FRAGILE',
  'LIQUID',
  'BATTERY_ELECTRONIC',
  'CUSTOMS_SENSITIVE',
] as const;
export type RestrictionFlag = (typeof RESTRICTION_FLAGS)[number];

/** Overall shipping eligibility. `UNVERIFIED` is the default — we never assume shippable. */
export const SHIPPING_ELIGIBILITY = ['UNVERIFIED', 'ALLOWED', 'RESTRICTED', 'NOT_ALLOWED'] as const;
export type ShippingEligibility = (typeof SHIPPING_ELIGIBILITY)[number];
