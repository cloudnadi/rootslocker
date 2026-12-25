import {
  DEFAULT_CONFIG,
  type Address,
  type AppNotification,
  type AuditLogEntry,
  type Category,
  type Expense,
  type MonthClose,
  type PayrollEntry,
  type StaffClaim,
  type IdentityVerification,
  type Overhead,
  type GiftOrder,
  type ContentPage,
  type CustomerNote,
  type Locker,
  type LockerItem,
  type Order,
  type Invoice,
  type Payment,
  type PlatformConfig,
  type Product,
  type Quotation,
  type Refund,
  type Shipment,
  type ShoppingRequest,
  type SupportMessage,
  type SupportTicket,
  type TrackingEvent,
  type UserProfile,
  type WalkInQuote,
} from '@rootslocker/shared';
import { conflict } from '../lib/errors';
import { formatLockerId } from '../lib/ids';
import { ChildCollection, EntityRepository, stripKeys } from './repository';
import { OfferRepository } from '../benefits/repository';
import { CreditRepository } from '../benefits/credit-repository';
import { ReferralRepository } from '../benefits/referral-repository';
import { WelcomeCampaignRepository } from '../benefits/welcome-repository';
import { NewYearSendRepository } from '../benefits/new-year-repository';
import { createShipCheckRepos, type ShipCheckRepos } from './ship-check-repos';
import type { Store, WriteOp } from './store';

export class UserRepository extends EntityRepository<UserProfile> {
  constructor(store: Store) {
    super(store, { type: 'USER', prefix: 'USER', owner: (u) => u.userId, status: (u) => u.status });
  }

  /** Creates the profile and a unique e-mail lookup item atomically. */
  async createWithEmail(profile: UserProfile) {
    try {
      await this.store.transactWrite([
        this.createOp(profile),
        {
          type: 'put',
          item: { PK: `EMAIL#${profile.email.toLowerCase()}`, SK: 'LOOKUP', userId: profile.userId, _type: 'EMAIL_LOOKUP' },
          mustNotExist: true,
        },
      ]);
    } catch (err) {
      if ((err as Error).name === 'VersionConflictError') throw conflict('A profile already exists for this account');
      throw err;
    }
    return profile;
  }

  async findByEmail(email: string) {
    const lookup = await this.store.get(`EMAIL#${email.toLowerCase()}`, 'LOOKUP');
    return lookup ? this.get(String(lookup.userId)) : undefined;
  }
}

export class AddressRepository extends EntityRepository<Address> {
  constructor(store: Store) {
    super(store, { type: 'ADDRESS', prefix: 'ADDRESS', owner: (a) => a.userId });
  }
}

export class LockerRepository extends EntityRepository<Locker> {
  constructor(store: Store) {
    super(store, { type: 'LOCKER', prefix: 'LOCKER', owner: (l) => l.userId, status: (l) => l.status });
  }

  /** Allocates the next sequential locker ID (ROOTS-000001…) using an atomic counter. */
  async nextLockerId() {
    const seq = await this.store.increment('COUNTER#LOCKER', 'COUNTER', 'value');
    return formatLockerId(seq + 1000); // start at ROOTS-001001
  }
}

export class LockerItemRepository extends EntityRepository<LockerItem> {
  constructor(store: Store) {
    super(store, { type: 'LOCKER_ITEM', prefix: 'ITEM', owner: (i) => i.userId, status: (i) => i.status });
  }
}

export class ShoppingRequestRepository extends EntityRepository<ShoppingRequest> {
  constructor(store: Store) {
    super(store, { type: 'SHOPPING_REQUEST', prefix: 'SR', owner: (r) => r.userId, status: (r) => r.status });
  }
}

export class QuotationRepository extends EntityRepository<Quotation> {
  constructor(store: Store) {
    super(store, { type: 'QUOTATION', prefix: 'QUOTE', owner: (q) => q.userId, status: (q) => q.status });
  }
}

export class OrderRepository extends EntityRepository<Order> {
  constructor(store: Store) {
    super(store, { type: 'ORDER', prefix: 'ORDER', owner: (o) => o.userId, status: (o) => o.status });
  }
}

export class PaymentRepository extends EntityRepository<Payment> {
  constructor(store: Store) {
    super(store, { type: 'PAYMENT', prefix: 'PAYMENT', owner: (p) => p.userId, status: (p) => p.status });
  }
}

export class InvoiceRepository extends EntityRepository<Invoice> {
  constructor(store: Store) {
    super(store, { type: 'INVOICE', prefix: 'INVOICE', owner: (i) => i.userId, status: (i) => i.status });
  }

  /**
   * The next invoice number in a financial year (atomic, sequential, restarts each April), per series: D (domestic),
   * E (export under LUT), CN (credit notes). Without a series, the single series used before Dec 2026.
   */
  nextSequence(financialYear: string, series?: 'D' | 'E' | 'CN') {
    return this.store.increment(`COUNTER#INVOICE#${financialYear}${series ? `#${series}` : ''}`, 'COUNTER', 'value');
  }

  /**
   * Claims the right to issue a payment's invoices, so two requests at once (the payment webhook and a download) never
   * both take numbers. A claim older than `staleMs` (a crashed attempt) is taken over. False when another request holds it.
   */
  async claimIssue(paymentId: string, now: Date, staleMs = 60_000): Promise<boolean> {
    const pk = `INVOICE_ISSUE#${paymentId}`;
    try {
      await this.store.put({ PK: pk, SK: 'LOCK', _type: 'INVOICE_ISSUE_LOCK', at: now.toISOString() }, { mustNotExist: true });
      return true;
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError') throw err;
      const held = await this.store.get(pk, 'LOCK');
      if (held && now.getTime() - Date.parse(String(held.at)) < staleMs) return false;
      await this.store.delete(pk, 'LOCK');
      return this.claimIssue(paymentId, now, staleMs);
    }
  }

  /** Gives up a claim (the attempt failed before anything was issued), so the next attempt can issue. */
  releaseIssue(paymentId: string) {
    return this.store.delete(`INVOICE_ISSUE#${paymentId}`, 'LOCK');
  }

  /** Creates a payment's invoices together: all or none. */
  createAll(invoices: Invoice[]) {
    return this.store.transactWrite(invoices.map((i) => this.createOp(i)));
  }

  /** A payment's invoices: one, or the export invoice and the domestic invoice (`<paymentId>-D`) of a mixed order. */
  async forPayment(paymentId: string): Promise<Invoice[]> {
    const found = await Promise.all([this.get(paymentId), this.get(`${paymentId}-D`)]);
    return found.filter((i): i is Invoice => !!i);
  }
}

export class WalkInQuoteRepository extends EntityRepository<WalkInQuote> {
  constructor(store: Store) {
    super(store, { type: 'WALK_IN_QUOTE', prefix: 'WALKINQUOTE', status: (q) => q.status });
  }
}

export class RefundRepository extends EntityRepository<Refund> {
  constructor(store: Store) {
    super(store, { type: 'REFUND', prefix: 'REFUND', owner: (r) => r.userId, status: (r) => r.status });
  }
}

export class ShipmentRepository extends EntityRepository<Shipment> {
  readonly events: ChildCollection<TrackingEvent>;
  constructor(store: Store) {
    super(store, { type: 'SHIPMENT', prefix: 'SHIPMENT', owner: (s) => s.userId, status: (s) => s.status });
    this.events = new ChildCollection<TrackingEvent>(store, 'SHIPMENT', 'EVENT', (e) => e.occurredAt);
  }

  /** The lookup record that finds a shipment by its customer-facing number (public tracking page). */
  numberLookupItem(s: Pick<Shipment, 'id' | 'shipmentNumber'>) {
    return { PK: `SHIPMENTNO#${s.shipmentNumber.toUpperCase()}`, SK: 'LOOKUP', shipmentId: s.id, _type: 'SHIPMENT_NUMBER_LOOKUP' };
  }

  /** Creates the shipment and its number lookup together. */
  override async create(s: Shipment): Promise<Shipment> {
    await this.store.transactWrite([this.createOp(s), { type: 'put', item: this.numberLookupItem(s), mustNotExist: true }]);
    return s;
  }

  /** Writes the number lookup for a shipment created before lookups existed (idempotent). */
  async putNumberLookup(s: Pick<Shipment, 'id' | 'shipmentNumber'>) {
    await this.store.put(this.numberLookupItem(s));
  }

  /** Deletes the shipment record and its number lookup (tracking events are removed separately via `events`). */
  async deleteWithLookup(s: Pick<Shipment, 'id' | 'shipmentNumber'>) {
    await this.store.delete(`SHIPMENTNO#${s.shipmentNumber.toUpperCase()}`, 'LOOKUP');
    await this.delete(s.id);
  }

  async findByNumber(shipmentNumber: string): Promise<Shipment | undefined> {
    const lookup = await this.store.get(`SHIPMENTNO#${shipmentNumber.toUpperCase()}`, 'LOOKUP');
    return lookup ? this.get(String(lookup.shipmentId)) : undefined;
  }
}

export class GiftOrderRepository extends EntityRepository<GiftOrder> {
  constructor(store: Store) {
    super(store, { type: 'GIFT_ORDER', prefix: 'GIFT', owner: (g) => g.userId, status: (g) => g.status });
  }
}

export class ExpenseRepository extends EntityRepository<Expense> {
  constructor(store: Store) {
    super(store, { type: 'EXPENSE', prefix: 'EXPENSE', owner: (e) => e.recordedBy, status: (e) => e.category });
  }
}

export class OverheadRepository extends EntityRepository<Overhead> {
  constructor(store: Store) {
    super(store, { type: 'OVERHEAD', prefix: 'OVERHEAD', owner: (o) => o.recordedBy, status: (o) => o.status });
  }
}

export class ClaimRepository extends EntityRepository<StaffClaim> {
  constructor(store: Store) {
    super(store, { type: 'CLAIM', prefix: 'CLAIM', owner: (c) => c.claimantId, status: (c) => c.status });
  }
}

export class IdentityVerificationRepository extends EntityRepository<IdentityVerification> {
  constructor(store: Store) {
    super(store, { type: 'ID_VERIFICATION', prefix: 'IDV', owner: (v) => v.userId, status: (v) => v.status });
  }

  /** Writes a submission together with the customer's profile summary, all or nothing (both version-checked). */
  writeWithProfile(ops: WriteOp[]) {
    return this.store.transactWrite(ops);
  }
}

export class PayrollRepository extends EntityRepository<PayrollEntry> {
  constructor(store: Store) {
    super(store, { type: 'PAYROLL', prefix: 'PAYROLL', owner: (p) => p.staffId, status: (p) => p.status });
  }
}

export class MonthCloseRepository extends EntityRepository<MonthClose> {
  constructor(store: Store) {
    super(store, { type: 'MONTH_CLOSE', prefix: 'MONTHCLOSE', status: (m) => m.status });
  }
}

export class NotificationRepository extends EntityRepository<AppNotification> {
  constructor(store: Store) {
    super(store, { type: 'NOTIFICATION', prefix: 'NOTIF', owner: (n) => n.userId });
  }
}

export class TicketRepository extends EntityRepository<SupportTicket> {
  readonly messages: ChildCollection<SupportMessage>;
  constructor(store: Store) {
    super(store, { type: 'TICKET', prefix: 'TICKET', owner: (t) => t.userId, status: (t) => t.status });
    this.messages = new ChildCollection<SupportMessage>(store, 'TICKET', 'MSG', (m) => m.createdAt);
  }
}

export class ProductRepository extends EntityRepository<Product> {
  constructor(store: Store) {
    super(store, { type: 'PRODUCT', prefix: 'PRODUCT', status: (p) => p.status });
  }

  async findBySlug(slug: string) {
    const lookup = await this.store.get(`PRODUCTSLUG#${slug}`, 'LOOKUP');
    return lookup ? this.get(String(lookup.productId)) : undefined;
  }

  async createWithSlug(p: Product) {
    try {
      await this.store.transactWrite([
        this.createOp(p),
        { type: 'put', item: { PK: `PRODUCTSLUG#${p.slug}`, SK: 'LOOKUP', productId: p.id, _type: 'SLUG_LOOKUP' }, mustNotExist: true },
      ]);
    } catch (err) {
      if ((err as Error).name === 'VersionConflictError') throw conflict('A product with this slug already exists');
      throw err;
    }
    return p;
  }
}

export class CategoryRepository extends EntityRepository<Category> {
  constructor(store: Store) {
    super(store, { type: 'CATEGORY', prefix: 'CATEGORY' });
  }
}

export class ContentRepository extends EntityRepository<ContentPage> {
  constructor(store: Store) {
    super(store, { type: 'CONTENT', prefix: 'CONTENT', status: (c) => (c.published ? 'PUBLISHED' : 'DRAFT') });
  }
}

export class CustomerNoteRepository {
  private readonly col: ChildCollection<CustomerNote>;
  constructor(store: Store) {
    this.col = new ChildCollection<CustomerNote>(store, 'USER', 'NOTE', (n) => n.createdAt);
  }
  add(note: CustomerNote) {
    return this.col.add(note.userId, note);
  }
  list(userId: string) {
    return this.col.list(userId, true);
  }
}

export class AuditRepository {
  constructor(private readonly store: Store) {}

  toItem(e: AuditLogEntry) {
    const sortable = `${e.timestamp}#${e.id}`;
    return {
      ...(e as unknown as Record<string, unknown>),
      PK: `AUDIT#${e.entityType}#${e.entityId}`,
      SK: sortable,
      _type: 'AUDIT',
      GSI3PK: 'TYPE#AUDIT',
      GSI3SK: sortable,
      ...(e.subjectUserId ? { GSI1PK: `OWNER#${e.subjectUserId}`, GSI1SK: `AUDIT#${sortable}` } : {}),
    };
  }

  async add(e: AuditLogEntry) {
    await this.store.put(this.toItem(e));
  }

  op(e: AuditLogEntry) {
    return { type: 'put' as const, item: this.toItem(e) };
  }

  async forEntity(entityType: string, entityId: string) {
    const res = await this.store.query({ pk: `AUDIT#${entityType}#${entityId}`, descending: true, limit: 200 });
    return res.items.map((i) => stripKeys<AuditLogEntry>(i));
  }

  async forUser(userId: string, limit = 100) {
    const res = await this.store.query({ index: 'GSI1', pk: `OWNER#${userId}`, skPrefix: 'AUDIT#', descending: true, limit });
    return res.items.map((i) => this.fromItem(i));
  }

  async recent(o: { limit?: number; cursor?: string } = {}) {
    const res = await this.store.query({ index: 'GSI3', pk: 'TYPE#AUDIT', descending: true, limit: o.limit ?? 50, cursor: o.cursor });
    return { items: res.items.map((i) => this.fromItem(i)), nextCursor: res.cursor };
  }

  private fromItem(i: Parameters<typeof stripKeys>[0]): AuditLogEntry {
    return stripKeys<AuditLogEntry>(i);
  }
}

/**
 * Text saved before Dec 2026 that is no longer right: carrier notes that contradict the all-in prices and Admin → GST,
 * and the job title typed in place of the grievance officer's name. Only these exact texts are replaced.
 */
const OUTDATED_CARRIER_NOTES = new Set(['Customs clearance and origin handling are charged separately', 'GST is added to the final invoice']);

function withoutOutdatedText(c: PlatformConfig): PlatformConfig {
  const carriers = c.carriers.map((x) => (x.extraCharges ? { ...x, extraCharges: x.extraCharges.filter((n) => !OUTDATED_CARRIER_NOTES.has(n.trim())) } : x));
  const officer = c.business.grievanceOfficerName?.trim() === 'Grievance Officer' ? DEFAULT_CONFIG.business.grievanceOfficerName : c.business.grievanceOfficerName;
  return { ...c, carriers, business: { ...c.business, grievanceOfficerName: officer } };
}

export class ConfigRepository {
  constructor(private readonly store: Store) {}

  async get(): Promise<PlatformConfig> {
    const item = await this.store.get('CONFIG', 'CURRENT');
    if (!item) return structuredClone(DEFAULT_CONFIG);
    // `supportedCountries` was once an admin setting; the destination list now lives only in shared/src/destinations.ts.
    const { PK: _pk, SK: _sk, _type: _t, supportedCountries: _legacy, ...rest } = item;
    return withoutOutdatedText({ ...structuredClone(DEFAULT_CONFIG), ...(rest as unknown as PlatformConfig) });
  }

  async save(config: PlatformConfig, expectedVersion: number) {
    await this.store.put(
      { ...(config as unknown as Record<string, unknown>), PK: 'CONFIG', SK: 'CURRENT', _type: 'CONFIG' },
      { expectedVersion },
    );
    // Keep an immutable copy of each version for traceability.
    await this.store.put({
      ...(config as unknown as Record<string, unknown>),
      PK: 'CONFIG',
      SK: `VERSION#${String(config.version).padStart(8, '0')}`,
      _type: 'CONFIG_VERSION',
    });
  }
}

export interface Repositories extends ShipCheckRepos {
  users: UserRepository;
  addresses: AddressRepository;
  lockers: LockerRepository;
  items: LockerItemRepository;
  shoppingRequests: ShoppingRequestRepository;
  quotations: QuotationRepository;
  orders: OrderRepository;
  payments: PaymentRepository;
  invoices: InvoiceRepository;
  walkInQuotes: WalkInQuoteRepository;
  refunds: RefundRepository;
  shipments: ShipmentRepository;
  giftOrders: GiftOrderRepository;
  expenses: ExpenseRepository;
  overheads: OverheadRepository;
  claims: ClaimRepository;
  identityVerifications: IdentityVerificationRepository;
  payroll: PayrollRepository;
  monthCloses: MonthCloseRepository;
  notifications: NotificationRepository;
  tickets: TicketRepository;
  products: ProductRepository;
  categories: CategoryRepository;
  content: ContentRepository;
  notes: CustomerNoteRepository;
  audit: AuditRepository;
  config: ConfigRepository;
  /** Owned by the benefits module (backend/src/benefits); other code goes through its front door. */
  offers: OfferRepository;
  credit: CreditRepository;
  referrals: ReferralRepository;
  welcomeCampaigns: WelcomeCampaignRepository;
  newYearSends: NewYearSendRepository;
}

export function createRepositories(store: Store): Repositories {
  return {
    users: new UserRepository(store),
    addresses: new AddressRepository(store),
    lockers: new LockerRepository(store),
    items: new LockerItemRepository(store),
    shoppingRequests: new ShoppingRequestRepository(store),
    quotations: new QuotationRepository(store),
    orders: new OrderRepository(store),
    payments: new PaymentRepository(store),
    invoices: new InvoiceRepository(store),
    walkInQuotes: new WalkInQuoteRepository(store),
    refunds: new RefundRepository(store),
    shipments: new ShipmentRepository(store),
    giftOrders: new GiftOrderRepository(store),
    expenses: new ExpenseRepository(store),
    overheads: new OverheadRepository(store),
    claims: new ClaimRepository(store),
    identityVerifications: new IdentityVerificationRepository(store),
    payroll: new PayrollRepository(store),
    monthCloses: new MonthCloseRepository(store),
    notifications: new NotificationRepository(store),
    tickets: new TicketRepository(store),
    products: new ProductRepository(store),
    categories: new CategoryRepository(store),
    content: new ContentRepository(store),
    notes: new CustomerNoteRepository(store),
    audit: new AuditRepository(store),
    config: new ConfigRepository(store),
    offers: new OfferRepository(store),
    credit: new CreditRepository(store),
    referrals: new ReferralRepository(store),
    welcomeCampaigns: new WelcomeCampaignRepository(store),
    newYearSends: new NewYearSendRepository(store),
    ...createShipCheckRepos(store),
  };
}
