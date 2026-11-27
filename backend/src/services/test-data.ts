import type { Deps } from './context';

export const CLEAR_TARGETS = ['items', 'orders', 'quotations', 'shopping-requests', 'shopping-list', 'tickets', 'gift-orders', 'notifications'] as const;
export type ClearTarget = (typeof CLEAR_TARGETS)[number];

export interface ClearOptions {
  /** Whose test data to clear. Always explicit: there is no "everything" default. */
  userIds: string[];
  /**
   * Signed-out form submissions to clear (contact, quote request, hamper request): support tickets with no account whose
   * guest e-mail matches. Exact addresses, or `name+*@domain` for that mailbox and all its plus-tags. Needs `tickets`.
   */
  guestEmails?: string[];
  /** What to clear. Default all of CLEAR_TARGETS. */
  targets?: ClearTarget[];
  /** Actually delete. Without it nothing is changed and the report says what would be. */
  apply?: boolean;
  /** Also delete orders that have an issued GST invoice (with the invoice). Off by default: invoice numbers are sequential records. */
  includeInvoiced?: boolean;
}

export interface ClearReport {
  apply: boolean;
  users: { userId: string; email: string }[];
  items: { id: string; lockerId: string; productName: string; status: string }[];
  itemsKept: { id: string; productName: string; reason: string }[];
  orders: { id: string; orderNumber: string; status: string }[];
  ordersKept: { id: string; orderNumber: string; reason: string }[];
  payments: { id: string; paymentId: string }[];
  refunds: { id: string }[];
  quotations: { id: string; quotationNumber: string }[];
  quotationsKept: { id: string; quotationNumber: string; reason: string }[];
  shoppingRequests: { id: string; requestNumber: string; status: string }[];
  shoppingRequestsKept: { id: string; requestNumber: string; reason: string }[];
  shoppingList: { id: string; productName: string }[];
  invoices: { id: string; invoiceNumber: string }[];
  tickets: { id: string; ticketNumber: string; subject: string; from: string }[];
  giftOrders: { id: string; giftOrderNumber: string; status: string }[];
  giftOrdersKept: { id: string; giftOrderNumber: string; reason: string }[];
  notifications: { id: string }[];
  /** Messages inside the cleared tickets (deleted with them). */
  ticketMessages: number;
  /** Uploaded photo / invoice files that belong to the cleared items. They stay in storage (the app has no delete for them). */
  filesLeftInStorage: number;
}

/**
 * Clears test data for the named accounts: locker items, orders (with their payments and refunds), quotations, shopping
 * requests, the shopping list, gift orders, support tickets (with their messages) and notifications, and invoices only
 * on request. Also signed-out form submissions (tickets) sent from the given guest e-mails. Dry run unless `apply`. Refused in production.
 *
 * Kept on purpose, and listed in the report: orders with an issued GST invoice (unless `includeInvoiced`), orders whose
 * shipment is still in flight, items that are part of a shipment, and quotations another kept order still uses.
 */
export async function clearTestData(deps: Deps, opts: ClearOptions): Promise<ClearReport> {
  if (deps.settings.stage === 'production') throw new Error('Refusing to clear data in production.');
  const guestMatchers = (opts.guestEmails ?? []).map(guestEmailMatcher);
  if (!opts.userIds.length && !guestMatchers.length) throw new Error('Name the accounts (userIds) or guest e-mails to clear. There is no "all accounts" default.');
  const targets = new Set<ClearTarget>(opts.targets?.length ? opts.targets : CLEAR_TARGETS);
  const apply = opts.apply ?? false;
  const r: ClearReport = { apply, users: [], items: [], itemsKept: [], orders: [], ordersKept: [], payments: [], refunds: [], quotations: [], quotationsKept: [], shoppingRequests: [], shoppingRequestsKept: [], shoppingList: [], invoices: [], tickets: [], giftOrders: [], giftOrdersKept: [], notifications: [], ticketMessages: 0, filesLeftInStorage: 0 };
  const del = {
    items: [] as string[], shoppingRequests: [] as string[], shoppingList: [] as string[], orders: [] as string[], payments: [] as string[], refunds: [] as string[], quotations: [] as string[], invoices: [] as string[],
    tickets: [] as string[], giftOrders: [] as string[], notifications: [] as string[],
  };

  for (const userId of [...new Set(opts.userIds)]) {
    const profile = await deps.repos.users.get(userId);
    if (!profile) throw new Error(`No account with id ${userId}.`);
    r.users.push({ userId, email: profile.email });

    if (targets.has('items')) {
      for (const item of await deps.repos.items.listAllByOwner(userId)) {
        if (item.shipmentId) {
          const s = await deps.repos.shipments.get(item.shipmentId);
          if (s) { r.itemsKept.push({ id: item.id, productName: item.productName, reason: `part of shipment ${s.shipmentNumber}` }); continue; }
        }
        r.items.push({ id: item.id, lockerId: item.lockerId, productName: item.productName, status: item.status });
        r.filesLeftInStorage += item.photos.length + (item.invoiceKey ? 1 : 0);
        del.items.push(item.id);
      }
    }

    // Orders that stay (not selected, or kept below) still point at their quotation and request, which must then stay too.
    const keepQuotations = new Map<string, string>();
    const keepRequests = new Map<string, string>();
    const keepGifts = new Map<string, string>();
    const keepFor = (o: { id: string; orderNumber: string; quotationId?: string; subjectType?: string; subjectId?: string }, why: string) => {
      if (o.quotationId) keepQuotations.set(o.quotationId, `used by order ${o.orderNumber} (${why})`);
      if (o.subjectType === 'SHOPPING_REQUEST' && o.subjectId) keepRequests.set(o.subjectId, `used by order ${o.orderNumber} (${why})`);
      if (o.subjectType === 'GIFT_ORDER' && o.subjectId) keepGifts.set(o.subjectId, `used by order ${o.orderNumber} (${why})`);
    };
    const userOrders = await deps.repos.orders.listAllByOwner(userId);
    if (!targets.has('orders')) for (const o of userOrders) keepFor(o, 'not being cleared');

    if (targets.has('orders')) {
      const [orders, payments, refunds, invoices] = await Promise.all([
        Promise.resolve(userOrders),
        deps.repos.payments.listAllByOwner(userId),
        deps.repos.refunds.listAllByOwner(userId),
        deps.repos.invoices.listAllByOwner(userId),
      ]);
      const invoiceByPayment = new Map(invoices.map((i) => [i.paymentId, i]));
      const chosen = [];
      for (const o of orders) {
        const own = payments.filter((p) => p.orderId === o.id);
        const invoiced = own.map((p) => invoiceByPayment.get(p.id)).filter((i) => !!i);
        if (invoiced.length && !opts.includeInvoiced) { r.ordersKept.push({ id: o.id, orderNumber: o.orderNumber, reason: `has GST invoice ${invoiced[0]!.invoiceNumber}` }); keepFor(o, 'kept'); continue; }
        if (o.subjectType === 'SHIPMENT' && o.subjectId) {
          const s = await deps.repos.shipments.get(o.subjectId);
          if (s && !['DELIVERED', 'CANCELLED'].includes(s.status)) { r.ordersKept.push({ id: o.id, orderNumber: o.orderNumber, reason: `shipment ${s.shipmentNumber} is ${s.status}` }); keepFor(o, 'kept'); continue; }
        }
        chosen.push({ o, own, invoiced });
      }
      for (const { o, own, invoiced } of chosen) {
        r.orders.push({ id: o.id, orderNumber: o.orderNumber, status: o.status });
        del.orders.push(o.id);
        for (const p of own) {
          r.payments.push({ id: p.id, paymentId: p.paymentId });
          del.payments.push(p.id);
          for (const f of refunds.filter((x) => x.paymentId === p.id)) { r.refunds.push({ id: f.id }); del.refunds.push(f.id); }
        }
        for (const i of invoiced) { r.invoices.push({ id: i!.id, invoiceNumber: i!.invoiceNumber }); del.invoices.push(i!.id); }
      }
    }

    // Quotations, shopping requests and the shopping list are cleared in their own right: most test ones never became an order.
    if (targets.has('quotations')) {
      for (const q of await deps.repos.quotations.listAllByOwner(userId)) {
        const why = keepQuotations.get(q.id);
        if (why) r.quotationsKept.push({ id: q.id, quotationNumber: q.quotationNumber, reason: why });
        else { r.quotations.push({ id: q.id, quotationNumber: q.quotationNumber }); del.quotations.push(q.id); }
      }
    } else if (targets.has('orders')) {
      // Clearing orders alone also removes the quotation each deleted order came from, unless something else still uses it.
      const quotations = await deps.repos.quotations.listAllByOwner(userId);
      for (const o of r.orders) {
        const full = userOrders.find((x) => x.id === o.id);
        const q = full?.quotationId ? quotations.find((x) => x.id === full.quotationId) : undefined;
        if (q && !keepQuotations.has(q.id) && !del.quotations.includes(q.id)) { r.quotations.push({ id: q.id, quotationNumber: q.quotationNumber }); del.quotations.push(q.id); }
      }
    }
    if (targets.has('shopping-requests')) {
      for (const sr of await deps.repos.shoppingRequests.listAllByOwner(userId)) {
        const why = keepRequests.get(sr.id);
        if (why) r.shoppingRequestsKept.push({ id: sr.id, requestNumber: sr.requestNumber, reason: why });
        else { r.shoppingRequests.push({ id: sr.id, requestNumber: sr.requestNumber, status: sr.status }); del.shoppingRequests.push(sr.id); }
      }
    }
    if (targets.has('shopping-list')) {
      for (const li of await deps.repos.shoppingList.listAllByOwner(userId)) { r.shoppingList.push({ id: li.id, productName: li.productName }); del.shoppingList.push(li.id); }
    }
    if (targets.has('gift-orders')) {
      for (const g of await deps.repos.giftOrders.listAllByOwner(userId)) {
        const why = keepGifts.get(g.id);
        if (why) r.giftOrdersKept.push({ id: g.id, giftOrderNumber: g.giftOrderNumber, reason: why });
        else { r.giftOrders.push({ id: g.id, giftOrderNumber: g.giftOrderNumber, status: g.status }); del.giftOrders.push(g.id); }
      }
    }
    if (targets.has('tickets')) {
      for (const t of await deps.repos.tickets.listAllByOwner(userId)) { r.tickets.push({ id: t.id, ticketNumber: t.ticketNumber, subject: t.subject, from: profile.email }); del.tickets.push(t.id); }
    }
    if (targets.has('notifications')) {
      for (const n of await deps.repos.notifications.listAllByOwner(userId)) { r.notifications.push({ id: n.id }); del.notifications.push(n.id); }
    }
  }

  // Signed-out submissions have no account: find them among all tickets by the guest e-mail they were sent with.
  if (guestMatchers.length && targets.has('tickets')) {
    let cursor: string | undefined;
    do {
      const page = await deps.repos.tickets.listAll({ limit: 200, cursor });
      for (const t of page.items) {
        if (t.userId || !t.guestEmail || del.tickets.includes(t.id)) continue;
        if (guestMatchers.some((m) => m(t.guestEmail!))) { r.tickets.push({ id: t.id, ticketNumber: t.ticketNumber, subject: t.subject, from: t.guestEmail }); del.tickets.push(t.id); }
      }
      cursor = page.nextCursor;
    } while (cursor);
  }

  if (apply) {
    for (const id of del.invoices) await deps.repos.invoices.delete(id);
    for (const id of del.refunds) await deps.repos.refunds.delete(id);
    for (const id of del.payments) await deps.repos.payments.delete(id);
    for (const id of del.orders) await deps.repos.orders.delete(id);
    for (const id of del.quotations) await deps.repos.quotations.delete(id);
    for (const id of del.items) await deps.repos.items.delete(id);
    for (const id of del.shoppingRequests) await deps.repos.shoppingRequests.delete(id);
    for (const id of del.shoppingList) await deps.repos.shoppingList.delete(id);
    for (const id of del.giftOrders) await deps.repos.giftOrders.delete(id);
    for (const id of del.tickets) { r.ticketMessages += await deps.repos.tickets.messages.deleteAll(id); await deps.repos.tickets.delete(id); }
    for (const id of del.notifications) await deps.repos.notifications.delete(id);
    await deps.repos.audit.add({
      id: `test-data-cleared-${deps.clock.now().getTime()}`, actorId: 'script', actorType: 'SYSTEM', action: 'test_data.cleared', entityType: 'TEST_DATA', entityId: 'clear',
      newValue: { users: r.users.map((u) => u.userId), items: del.items.length, orders: del.orders.length, payments: del.payments.length, refunds: del.refunds.length, quotations: del.quotations.length, shoppingRequests: del.shoppingRequests.length, shoppingList: del.shoppingList.length, invoices: del.invoices.length, tickets: del.tickets.length, giftOrders: del.giftOrders.length, notifications: del.notifications.length, guestEmails: opts.guestEmails ?? [] },
      timestamp: deps.clock.now().toISOString(),
    });
  }
  return r;
}

/**
 * `qa@x.com` matches that address only; `qa+*@x.com` matches qa@x.com and every plus-tag of it (qa+quote@x.com).
 * Nothing broader: a `*` anywhere else is refused, so a typo cannot select every customer of a domain.
 */
export function guestEmailMatcher(pattern: string): (email: string) => boolean {
  const p = pattern.trim().toLowerCase();
  const m = /^([^*@+\s]+)(\+\*)?@([^*@\s]+\.[^*@\s]+)$/.exec(p);
  if (!m) throw new Error(`Guest e-mail "${pattern}" must be an address, or name+*@domain for a mailbox and its plus-tags.`);
  const [, local, tags, domain] = m;
  return (email) => {
    const e = email.trim().toLowerCase();
    if (!tags) return e === p;
    const at = e.lastIndexOf('@');
    if (at < 0 || e.slice(at + 1) !== domain) return false;
    const l = e.slice(0, at);
    return l === local || l.startsWith(`${local}+`);
  };
}
