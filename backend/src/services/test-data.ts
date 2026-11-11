import type { Deps } from './context';

export type ClearTarget = 'items' | 'orders';

export interface ClearOptions {
  /** Whose test data to clear. Always explicit: there is no "everything" default. */
  userIds: string[];
  /** What to clear. Default both. */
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
  invoices: { id: string; invoiceNumber: string }[];
  /** Uploaded photo / invoice files that belong to the cleared items. They stay in storage (the app has no delete for them). */
  filesLeftInStorage: number;
}

/**
 * Clears test locker items and test orders for the named accounts, with everything hanging off the orders: payments,
 * refunds, the quotations they came from and (only on request) invoices. Dry run unless `apply`. Refused in production.
 *
 * Kept on purpose, and listed in the report: orders with an issued GST invoice (unless `includeInvoiced`), orders whose
 * shipment is still in flight, items that are part of a shipment, and quotations another kept order still uses.
 */
export async function clearTestData(deps: Deps, opts: ClearOptions): Promise<ClearReport> {
  if (deps.settings.stage === 'production') throw new Error('Refusing to clear data in production.');
  if (!opts.userIds.length) throw new Error('Name the accounts to clear (userIds). There is no "all accounts" default.');
  const targets = new Set<ClearTarget>(opts.targets?.length ? opts.targets : ['items', 'orders']);
  const apply = opts.apply ?? false;
  const r: ClearReport = { apply, users: [], items: [], itemsKept: [], orders: [], ordersKept: [], payments: [], refunds: [], quotations: [], invoices: [], filesLeftInStorage: 0 };
  const del = {
    items: [] as string[], orders: [] as string[], payments: [] as string[], refunds: [] as string[], quotations: [] as string[], invoices: [] as string[],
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

    if (targets.has('orders')) {
      const [orders, payments, refunds, quotations, invoices] = await Promise.all([
        deps.repos.orders.listAllByOwner(userId),
        deps.repos.payments.listAllByOwner(userId),
        deps.repos.refunds.listAllByOwner(userId),
        deps.repos.quotations.listAllByOwner(userId),
        deps.repos.invoices.listAllByOwner(userId),
      ]);
      const invoiceByPayment = new Map(invoices.map((i) => [i.paymentId, i]));
      const keptQuotationIds = new Set<string>();
      const chosen = [];
      for (const o of orders) {
        const own = payments.filter((p) => p.orderId === o.id);
        const invoiced = own.map((p) => invoiceByPayment.get(p.id)).filter((i) => !!i);
        if (invoiced.length && !opts.includeInvoiced) { r.ordersKept.push({ id: o.id, orderNumber: o.orderNumber, reason: `has GST invoice ${invoiced[0]!.invoiceNumber}` }); if (o.quotationId) keptQuotationIds.add(o.quotationId); continue; }
        if (o.subjectType === 'SHIPMENT' && o.subjectId) {
          const s = await deps.repos.shipments.get(o.subjectId);
          if (s && !['DELIVERED', 'CANCELLED'].includes(s.status)) { r.ordersKept.push({ id: o.id, orderNumber: o.orderNumber, reason: `shipment ${s.shipmentNumber} is ${s.status}` }); if (o.quotationId) keptQuotationIds.add(o.quotationId); continue; }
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
        const q = o.quotationId ? quotations.find((x) => x.id === o.quotationId) : undefined;
        if (q && !keptQuotationIds.has(q.id) && !del.quotations.includes(q.id)) { r.quotations.push({ id: q.id, quotationNumber: q.quotationNumber }); del.quotations.push(q.id); }
      }
    }
  }

  if (apply) {
    for (const id of del.invoices) await deps.repos.invoices.delete(id);
    for (const id of del.refunds) await deps.repos.refunds.delete(id);
    for (const id of del.payments) await deps.repos.payments.delete(id);
    for (const id of del.orders) await deps.repos.orders.delete(id);
    for (const id of del.quotations) await deps.repos.quotations.delete(id);
    for (const id of del.items) await deps.repos.items.delete(id);
    await deps.repos.audit.add({
      id: `test-data-cleared-${deps.clock.now().getTime()}`, actorId: 'script', actorType: 'SYSTEM', action: 'test_data.cleared', entityType: 'TEST_DATA', entityId: 'clear',
      newValue: { users: r.users.map((u) => u.userId), items: del.items.length, orders: del.orders.length, payments: del.payments.length, refunds: del.refunds.length, quotations: del.quotations.length, invoices: del.invoices.length },
      timestamp: deps.clock.now().toISOString(),
    });
  }
  return r;
}
