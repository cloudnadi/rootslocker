import type { CurrencyCode, Money } from './currency';
import type { ItemShipCheck } from './ship-check';
import type { DutyEstimate } from './customs-duty';
import type { OrderCredit, OrderEarning, OrderOffer } from './benefits';
import type { ProfileIdentityVerification } from './identity';
import type {
  AddressType,
  GiftDeliveryMode,
  GiftOrderStatus,
  Occasion,
  ProductKind,
  ItemCondition,
  LockerItemSource,
  LockerItemStatus,
  LockerStatus,
  NotificationChannel,
  NotificationEvent,
  OrderStatus,
  PaymentStatus,
  PhotoKind,
  ProductStatus,
  QuotationStatus,
  QuotationSubject,
  RefundStatus,
  RestrictionFlag,
  ShipmentStatus,
  ShippingEligibility,
  ShoppingRequestSource,
  ShipmentSource,
  ShoppingRequestStatus,
  TicketCategory,
  TicketStatus,
  TrackingMilestone,
  TransactionType,
  UserStatus,
} from './statuses';

/** Fields common to every persisted entity. */
export interface BaseEntity {
  id: string;
  createdAt: string; // ISO-8601 UTC
  updatedAt: string;
  /** Optimistic-locking version, incremented on every write. */
  version: number;
}

export interface NotificationPreferences {
  email: boolean;
  inApp: boolean;
  sms: boolean;
  whatsapp: boolean;
  marketing: boolean;
}

export interface UserProfile extends BaseEntity {
  /** Cognito `sub`. `id` === `userId`. */
  userId: string;
  email: string;
  fullName: string;
  phone?: string;
  /** The customer's WhatsApp number, only when they gave one that differs from `phone`. */
  whatsappNumber?: string;
  country: string;
  /** Where the customer ships to — used by "Can I ship this?" (asked once on the shopping list). */
  destinationCountry?: string;
  preferredCurrency: CurrencyCode;
  preferredLanguage: string;
  lockerId?: string;
  status: UserStatus;
  notificationPreferences: NotificationPreferences;
  /** When the customer switched news and offers off (unsubscribe link or their settings). Cleared when they switch them on again. */
  marketingOptOutAt?: string;
  onboardingCompleted: boolean;
  /** Government-ID verification summary; absent until the customer submits an ID. Set only by the identity service. */
  identityVerification?: ProfileIdentityVerification;
  /** Set when staff registered the account for the customer (they were emailed a temporary password). */
  registeredByStaff?: { at: string; staffId: string; staffEmail?: string };
  /** Set while the account is DEACTIVATED: who switched it off, when and why. Cleared on reactivation (the audit log keeps it). */
  deactivation?: AccountDeactivation;
}

export interface AccountDeactivation {
  at: string;
  by: 'CUSTOMER' | 'STAFF';
  staffId?: string;
  staffEmail?: string;
  reason?: string;
}

export interface Address extends BaseEntity {
  userId: string;
  type: AddressType;
  label?: string;
  name: string;
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string;
  isDefault: boolean;
}

export interface Locker extends BaseEntity {
  /** Human-friendly locker reference, e.g. ROOTS-001234. Same as `id`. */
  lockerId: string;
  userId: string;
  status: LockerStatus;
  warehouseId: string;
}

export interface Dimensions {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface ItemPhoto {
  id: string;
  kind: PhotoKind;
  /** Private S3 object key. Never a public URL. */
  s3Key: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface LockerItem extends BaseEntity {
  lockerId: string;
  userId: string;
  source: LockerItemSource;
  status: LockerItemStatus;
  productName: string;
  seller?: string;
  orderReference?: string;
  trackingNumber?: string;
  expectedDeliveryDate?: string;
  expectedPackageCount?: number;
  /** Free-text reference of the pickup we arranged for this package (set when staff register it for the customer). */
  pickupRef?: string;
  /** The courier's charge for that pickup (INR paise), as staff entered it. Every package of the pickup carries the same value. Staff only. */
  pickupCarrierInr?: number;
  /** Staff member who registered this package on the customer's behalf (source STAFF_REGISTERED). */
  registeredBy?: string;
  /** Courier the seller is using (one of COURIERS), when the customer knows it. */
  courier?: string;
  /** Storage key of the purchase invoice the customer uploaded (PDF, JPG or PNG). */
  invoiceKey?: string;
  declaredValue?: Money;
  receivedAt?: string;
  weightGrams?: number;
  dimensions?: Dimensions;
  condition?: ItemCondition;
  storageLocation?: string;
  storageDeadline?: string;
  photos: ItemPhoto[];
  /** Set when staff received the parcel without photos: why, by whom and when. */
  photoOverride?: { reason: string; by: string; at: string };
  restrictionFlags: RestrictionFlag[];
  shippingEligibility: ShippingEligibility;
  customerActionRequired?: string;
  shoppingRequestId?: string;
  /** The personal-shopper request item this package fulfils (set when the item is purchased). */
  shoppingRequestItemId?: string;
  shipmentId?: string;
  notes?: string;
  /** "Can I ship this?" result for an expected package (indicative; staff confirm). */
  shipCheck?: ItemShipCheck;
}

export interface ShoppingRequestItem {
  id: string;
  productName: string;
  productUrl?: string;
  preferredStore?: string;
  quantity: number;
  size?: string;
  color?: string;
  brand?: string;
  maxBudget?: Money;
  originRequirement?: string;
  notes?: string;
  referenceImageKeys: string[];
  /** "Can I ship this?" result (indicative; the shopping agent confirms before buying). */
  shipCheck?: ItemShipCheck;
  /**
   * Filled by the shopping agent after purchase: one entry per supplier the line was bought from
   * (a grocery list can come from several shops). Read it through `purchaseEntriesOf`.
   */
  purchases?: PurchaseEntry[];
  /** @deprecated Older rows hold a single purchase here (a unit price). `purchaseEntriesOf` converts it. */
  purchase?: {
    supplier: string;
    supplierOrderRef?: string;
    unitPrice: Money;
    purchasedAt: string;
  };
}

/** What the shopper paid one supplier for a request line (the total for that supplier, not a unit price). */
export interface PurchaseEntry {
  supplier: string;
  supplierOrderRef?: string;
  amount: Money;
  purchasedAt: string;
}

export interface ShoppingRequest extends BaseEntity {
  requestNumber: string;
  userId: string;
  lockerId?: string;
  status: ShoppingRequestStatus;
  items: ShoppingRequestItem[];
  customerNotes?: string;
  assignedAgentId?: string;
  activeQuotationId?: string;
  orderId?: string;
  cancelledReason?: string;
  /** Shop invoices and photos of the purchased items, uploaded by the shopper and shown to the customer. */
  purchaseDocuments?: PurchaseDocument[];
  /** The shop's actual bill against the quoted product price; the difference goes on the customer's final bill. */
  priceAdjustment?: ShopperPriceAdjustment;
  /** How the request was created. Internal: never sent to the customer. Missing = `customer_portal`. */
  requestSource?: ShoppingRequestSource;
  /** Staff member who registered the request on the customer's behalf. Internal: never sent to the customer. */
  createdByStaff?: { id: string; email?: string };
  /** Client-generated key that makes a double submit of the staff form create one request only. Internal. */
  submissionKey?: string;
}

export interface PurchaseDocument {
  id: string;
  kind: 'INVOICE' | 'PHOTO';
  /** Private S3 object key. Never a public URL. */
  s3Key: string;
  contentType: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface ShopperPriceAdjustment {
  /** Product price on the paid quotation (INR paise, GST included as expected). */
  quotedProductInr: number;
  /** What the shops actually billed (INR paise, GST included). */
  actualProductInr: number;
  /** actual − quoted: positive is added to the final bill, negative is deducted. */
  differenceInr: number;
  /** Set when the difference was more than the allowed % above the quote: the customer approved it first. */
  customerApprovedOverage?: boolean;
  recordedAt: string;
  recordedBy: string;
  /** The approved shipping quotation that carried the difference (once it is on a final bill). */
  appliedQuotationId?: string;
}

export type QuotationLineCode =
  | 'PRODUCT'
  | 'SERVICE_FEE'
  | 'DOMESTIC_SHIPPING'
  /** Local pickup: our staff collect the goods (from a seller or the customer's family) and bring them to the hub. */
  | 'LOCAL_PICKUP'
  | 'HANDLING'
  | 'PACKAGING'
  | 'STORAGE'
  | 'INTERNATIONAL_SHIPPING'
  | 'TAX'
  | 'OTHER'
  | 'DISCOUNT'
  /** Personal Shopper: the shop's actual bill minus the quoted product price (signed), carried to the final bill. */
  | 'PRICE_ADJUSTMENT';

export interface QuotationLine {
  code: QuotationLineCode;
  label: string;
  /** Amount in the quotation's base currency (INR) minor units. */
  amount: number;
  estimated?: boolean;
}

/** What a shipment quotation commits to, copied onto the shipment when the customer accepts it. */
export interface ShipmentTerms {
  carrierCode?: string;
  serviceLevel?: string;
  estimatedDeliveryDays?: { min: number; max: number };
  packageDimensions?: Dimensions;
}

export interface Quotation extends BaseEntity {
  quotationNumber: string;
  userId: string;
  subjectType: QuotationSubject;
  subjectId: string;
  status: QuotationStatus;
  baseCurrency: 'INR';
  lines: QuotationLine[];
  totalBase: number;
  /** Customer-facing currency, locked at the time the quotation was sent. */
  displayCurrency: CurrencyCode;
  /** INR per 1 unit of displayCurrency, snapshot used for this quotation. */
  exchangeRate: number;
  totalDisplay: number;
  /** Shipment quotations: carrier, service, transit estimate and package size being quoted. */
  shipmentTerms?: ShipmentTerms;
  /**
   * Shipment quotations: approximate destination duty and import tax, worked out from the packages' declared values
   * when the quotation was created. Paid by the recipient on arrival; never part of the total or charged by us.
   */
  dutyEstimate?: DutyEstimate;
  validUntil?: string;
  notesToCustomer?: string;
  /** Shipment quotations: the shopping requests whose price difference is on this quotation (marked applied on approval). */
  priceAdjustmentRequestIds?: string[];
  changeRequest?: string;
  approvedAt?: string;
  createdBy: string;
}

export interface Order extends BaseEntity {
  orderNumber: string;
  userId: string;
  transactionType: TransactionType;
  status: OrderStatus;
  quotationId?: string;
  subjectType?: QuotationSubject;
  subjectId?: string;
  /** Currency and amount charged — locked at checkout, never silently changed. */
  amount: Money;
  baseAmountInr: number;
  exchangeRate: number;
  items?: OrderItem[];
  /**
   * The offer (discount code or automatic offer) applied at checkout. `amount` and `baseAmountInr` are already net of
   * it; the amount before the offer is `baseAmountInr + offer.discountInr`.
   */
  offer?: OrderOffer;
  /** RootsLocker Credit used on this order (taken off after the offer; `amount` and `baseAmountInr` are net of it). */
  credit?: OrderCredit;
  /** RootsLocker Credit earned on this order. */
  earning?: OrderEarning;
  /** Eligible charges paid other than with credit (paise), set at checkout: what credit is earned on once it is paid. */
  rewardsBaseInr?: number;
}

export interface OrderItem {
  productId?: string;
  description: string;
  quantity: number;
  unitPriceInr: number;
  /** The product's HSN code when the order was placed (goods we sell). */
  hsnCode?: string;
  /** The kind of line (absent = PRODUCT), e.g. DOMESTIC_SHIPPING for a hamper's delivery within India. */
  code?: QuotationLineCode;
}

export interface PaymentNextAction {
  /** CHECKOUT: open the provider's embedded checkout (e.g. Razorpay) with `checkout`. */
  type: 'REDIRECT' | 'INSTRUCTIONS' | 'CHECKOUT' | 'NONE';
  url?: string;
  instructionsKey?: string;
  checkout?: ProviderCheckout;
}

/** Everything the browser needs to open a provider checkout. Contains no secrets. */
export interface ProviderCheckout {
  provider: 'RAZORPAY';
  /** Public key id (rzp_live_… / rzp_test_…). */
  keyId: string;
  /** Provider order id (order_…). */
  orderId: string;
  /** Minor units, identical to the payment amount. */
  amount: number;
  currency: string;
}

export interface Payment extends BaseEntity {
  paymentId: string;
  userId: string;
  orderId: string;
  amount: Money;
  status: PaymentStatus;
  provider: string;
  /** Provider order/session reference (Razorpay: order_…). */
  providerReference?: string;
  /** Provider id of the successful charge (Razorpay: pay_…), needed for refunds. */
  providerPaymentId?: string;
  nextAction?: PaymentNextAction;
  refundedAmount: number;
  failureReason?: string;
  paidAt?: string;
}

export interface Refund extends BaseEntity {
  paymentId: string;
  userId: string;
  amount: Money;
  reason: string;
  status: RefundStatus;
  processedBy: string;
}

export interface Shipment extends BaseEntity {
  shipmentNumber: string;
  userId: string;
  lockerId: string;
  status: ShipmentStatus;
  itemIds: string[];
  destinationAddress: Omit<Address, keyof BaseEntity | 'userId' | 'isDefault' | 'type'>;
  customerNotes?: string;
  repackRequested: boolean;
  /** What the customer chose when asking for repacking, with the fee and weight estimate shown at the time. */
  repackOptions?: {
    removeSellerBoxes: boolean;
    fragileItemIds: string[];
    giftPreparation: boolean;
    estimatedFeeInr: number;
    estimatedWeightDeltaGrams: { min: number; max: number };
  };
  /** What the customer asked for when requesting shipping (informs the quotation; not a promise). */
  servicePreference?: 'ECONOMY' | 'EXPRESS' | 'EITHER';
  insuranceInterest?: boolean;
  totalWeightGrams: number;
  packedWeightGrams?: number;
  packedDimensions?: Dimensions;
  /** Estimate made when the shipment was requested: `amountInr` is the carrier charge; `handlingFeeInr` is our shipping handling fee on it. */
  estimate?: { amountInr: number; carrierCode?: string; handlingFeeInr?: number; note?: string };
  carrierCode?: string;
  serviceLevel?: string;
  estimatedDeliveryDays?: { min: number; max: number };
  trackingNumber?: string;
  activeQuotationId?: string;
  orderId?: string;
  restrictionWarnings: RestrictionFlag[];
  /** Staff only: how the shipment was requested. Absent = the customer. Never sent to customers. */
  requestSource?: ShipmentSource;
  /** Staff only: the team member who requested it for the customer. Never sent to customers. */
  createdByStaff?: { id: string; email?: string };
  /** Staff only: the browser form that created it, so a double submit cannot create two. */
  submissionKey?: string;
}

export interface TrackingEvent {
  id: string;
  shipmentId: string;
  milestone?: TrackingMilestone;
  status: ShipmentStatus;
  description: string;
  location?: string;
  occurredAt: string;
  source: 'ADMIN' | 'CARRIER' | 'SYSTEM';
  /** Staff-written events: the description and location reach the customer only when this is true (off by default). */
  customerVisible?: boolean;
  /** A note added without a status change; hidden from customers unless customerVisible. */
  noteOnly?: boolean;
}

export interface AppNotification extends BaseEntity {
  userId: string;
  event: NotificationEvent;
  title: string;
  body: string;
  link?: string;
  channels: NotificationChannel[];
  readAt?: string;
}

export interface SupportTicket extends BaseEntity {
  ticketNumber: string;
  userId?: string;
  guestEmail?: string;
  guestName?: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  assignedTo?: string;
  relatedEntity?: { type: string; id: string };
  lastMessageAt: string;
}

export interface SupportMessage {
  id: string;
  ticketId: string;
  authorType: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
  authorId?: string;
  authorName?: string;
  body: string;
  /** Internal notes are NEVER returned by customer APIs. */
  internal: boolean;
  createdAt: string;
}

export interface Product extends BaseEntity {
  slug: string;
  name: string;
  description: string;
  categorySlugs: string[];
  collectionSlugs: string[];
  brand?: string;
  supplier?: string;
  origin?: string;
  ingredients?: string;
  weightGrams?: number;
  priceInr: number;
  /** HSN code printed on the GST invoice for this product (goods we sell: Shop products, hampers). */
  hsnCode?: string;
  stock: number;
  status: ProductStatus;
  imageKeys: string[];
  restrictionFlags: RestrictionFlag[];
  shippingEligibility: ShippingEligibility;
  /** ISO country codes where the product may be shipped. Empty = none verified. */
  allowedCountries: string[];
  /** 'HAMPER' = curated gift hamper that can be delivered to a recipient. Defaults to 'PRODUCT'. */
  kind?: ProductKind;
  occasions?: Occasion[];
  /** "What's inside" for hampers, e.g. { name: 'Kaju Katli', quantity: '100 g' }. */
  hamperContents?: { name: string; quantity: string }[];
  /** Hampers only: can be delivered within India / shipped abroad. */
  localDelivery?: boolean;
  internationalDelivery?: boolean;
}

export interface GiftRecipient {
  name: string;
  phone: string;
  email?: string;
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

/** A gift hamper sent to a recipient — in India (LOCAL) or abroad (INTERNATIONAL). */
export interface GiftOrder extends BaseEntity {
  giftOrderNumber: string;
  userId: string;
  mode: GiftDeliveryMode;
  status: GiftOrderStatus;
  /** Absent for a custom hamper request (status REQUESTED): there is no catalogue product yet. */
  productId?: string;
  productName: string;
  quantity: number;
  unitPriceInr: number;
  /** Custom hamper request: what the sender wants to spend. */
  budget?: { amount: number; currency: string };
  /** Custom hamper request: what the sender has in mind (contents, dietary needs). */
  requestDetails?: string;
  /** LOCAL only: delivery fee charged at checkout (from configuration at order time). */
  deliveryFeeInr: number;
  recipient: GiftRecipient;
  occasion?: Occasion;
  giftMessage?: string;
  senderName: string;
  /** Recipient receives no price information (gift receipt). */
  hidePrices: boolean;
  preferredDeliveryDate?: string;
  specialInstructions?: string;
  restrictionWarnings: RestrictionFlag[];
  orderId?: string;
  activeQuotationId?: string;
  carrierCode?: string;
  trackingNumber?: string;
  dispatchedAt?: string;
  deliveredAt?: string;
  cancelledReason?: string;
}

export interface Category extends BaseEntity {
  slug: string;
  name: string;
  description?: string;
  kind: 'CATEGORY' | 'COLLECTION';
  sortOrder: number;
}

export interface ContentPage extends BaseEntity {
  slug: string;
  kind: 'LEGAL' | 'PAGE' | 'FAQ' | 'BANNER' | 'ARTICLE';
  title: string;
  /** Restricted markdown (headings, paragraphs, lists, bold, links). Rendered safely. */
  body: string;
  published: boolean;
  locale: string;
  updatedBy: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorType: 'ADMIN' | 'CUSTOMER' | 'SYSTEM';
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId: string;
  subjectUserId?: string;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string;
  timestamp: string;
}

export interface CustomerNote {
  id: string;
  userId: string;
  authorId: string;
  authorEmail?: string;
  body: string;
  createdAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor?: string;
}

/** A GST tax invoice, issued once for a paid payment and never edited afterwards. */
export interface Invoice extends BaseEntity {
  /** "RL/26-27/D/00001" (domestic) or "RL/26-27/E/00001" (export under LUT): unique and sequential per series within the financial year. Older invoices: "RL/26-27/000042". */
  invoiceNumber: string;
  /** D: domestic, E: contains a zero-rated export under LUT. Absent on invoices before Dec 2026. */
  series?: import('./gst').InvoiceSeries;
  financialYear: string;
  userId: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  paymentRef: string;
  issuedAt: string;
  status: 'ISSUED';
  supplier: { legalName: string; gstin: string; address: string; stateCode: string; email: string };
  /** `email` is empty on a walk-in invoice raised without one; `phone` and `gstin` are on walk-in invoices only. */
  customer: { name: string; email: string; lockerId?: string; country: string; stateCode?: string; address?: string; phone?: string; gstin?: string };
  supply: import('./gst').SupplyType;
  placeOfSupply: string;
  taxBasis: import('./gst').TaxBasis;
  lines: import('./gst').InvoiceLine[];
  totals: import('./gst').InvoiceTotals;
  /** What the customer was actually charged (may be another currency) and the rate used. */
  charged: Money;
  exchangeRate: number;
  lutNumber?: string;
  notes?: string;
  /** The other invoice(s) for the same order and payment: an order with domestic and export lines gets one of each. */
  linkedInvoiceNumbers?: string[];
  /** Raised by staff for a walk-in customer (userId WALK_IN; paymentId and orderId are the invoice's own id). */
  walkIn?: import('./walk-in-invoices').WalkInInvoiceDetails;
}
