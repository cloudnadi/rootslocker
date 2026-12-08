import type { Deps } from './context';
import { expenseTotals } from './expenses';
import { claimDashboardTotals } from './claims';
import { overheadDashboardTotals } from './overheads';
import { getCustomerLocker } from './locker';

const count = <T extends { status: string }>(items: T[], statuses: string[]) => items.filter((i) => statuses.includes(i.status)).length;

export async function customerDashboard(deps: Deps, userId: string) {
  const [locker, requests, shipments, payments, notifications, quotations] = await Promise.all([
    getCustomerLocker(deps, userId),
    deps.repos.shoppingRequests.listAllByOwner(userId),
    deps.repos.shipments.listAllByOwner(userId),
    deps.repos.payments.listAllByOwner(userId),
    deps.repos.notifications.listByOwner(userId, { limit: 5 }),
    deps.repos.quotations.listAllByOwner(userId),
  ]);
  const unpaid = new Set((await deps.repos.orders.listAllByOwner(userId)).filter((o) => o.status === 'PENDING_PAYMENT').map((o) => o.id));
  const latestFor = new Map<string, string>();
  for (const p of [...payments].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) latestFor.set(p.orderId, p.id);
  return {
    locker: { lockerId: locker.locker.lockerId, status: locker.locker.status, ...locker.summary },
    shoppingRequests: {
      pending: count(requests, ['SUBMITTED', 'REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED', 'APPROVED']),
      inProgress: count(requests, ['PURCHASE_IN_PROGRESS']),
      purchased: count(requests, ['PURCHASED', 'RECEIVED']),
      completed: count(requests, ['COMPLETED']),
    },
    shipments: {
      // The same words as the shipments list: Preparing covers "Shipping requested" and "Preparing"; once it is paid
      // a shipment is "Paid / being packed" (Paid, Packed, Label created) and never counts as Preparing.
      preparing: count(shipments, ['CONSOLIDATION_REQUESTED', 'PREPARING']),
      quotationPending: count(shipments, ['QUOTATION_PENDING']),
      paymentPending: count(shipments, ['PAYMENT_PENDING']),
      beingPacked: count(shipments, ['PAID', 'PACKED', 'LABEL_CREATED']),
      shipped: count(shipments, ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'EXCEPTION']),
      delivered: count(shipments, ['DELIVERED']),
    },
    payments: {
      pending: count(payments, ['PENDING', 'AUTHORIZED']),
      paid: count(payments, ['PAID']),
      failed: count(payments, ['FAILED']),
      refunded: count(payments, ['REFUNDED', 'PARTIALLY_REFUNDED']),
    },
    actionRequired: {
      quotationsToReview: quotations.filter((q) => q.status === 'SENT').map((q) => ({ id: q.id, quotationNumber: q.quotationNumber, subjectType: q.subjectType })),
      // Pending payments, and failed ones whose order is still unpaid (the latest attempt for it): both need the customer.
      paymentsDue: payments.filter((p) => p.status === 'PENDING' || (p.status === 'FAILED' && unpaid.has(p.orderId) && latestFor.get(p.orderId) === p.id)).map((p) => ({ id: p.id, paymentId: p.paymentId, amount: p.amount, status: p.status })),
    },
    notifications: notifications.items,
  };
}

export async function adminDashboard(deps: Deps, range: { from?: string; to?: string }) {
  const now = deps.clock.now();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const today = { from: startOfDay };
  const r = deps.repos;
  const period = { from: range.from, to: range.to };

  const [
    newCustomers, newRequests, packagesReceivedToday, awaitingInspection, stored, consolidationRequests,
    pendingQuotations, pendingPayments, shipmentsToday, openTickets, activeLockers, customersInPeriod, giftsToPrepare,
  ] = await Promise.all([
    r.users.countAll(today),
    r.shoppingRequests.countByStatus('SUBMITTED'),
    r.items.listAll({ ...today, limit: 1000 }).then((p) => p.items.filter((i) => i.receivedAt && i.receivedAt >= startOfDay).length),
    r.items.countByStatus('INSPECTION_PENDING'),
    r.items.countByStatus('STORED'),
    r.shipments.countByStatus('CONSOLIDATION_REQUESTED'),
    r.quotations.countByStatus('SENT'),
    r.payments.countByStatus('PENDING'),
    r.shipments.listAll({ limit: 1000 }).then((p) => p.items.filter((s) => s.updatedAt >= startOfDay && ['PICKED_UP', 'LABEL_CREATED'].includes(s.status)).length),
    Promise.all(['OPEN', 'ASSIGNED', 'IN_PROGRESS'].map((s) => r.tickets.countByStatus(s))).then((x) => x.reduce((a, b) => a + b, 0)),
    r.lockers.countByStatus('ACTIVE'),
    r.users.countAll(period),
    Promise.all(['REQUESTED', 'PAID', 'PREPARING', 'PACKED', 'QUOTATION_PENDING'].map((s) => r.giftOrders.countByStatus(s))).then((x) => x.reduce((a, b) => a + b, 0)),
  ]);

  // Revenue (INR base amounts of paid orders in the period).
  const paidOrders = [
    ...(await r.orders.listByStatus('PAID', { ...period, limit: 1000 })).items,
    ...(await r.orders.listByStatus('FULFILLING', { ...period, limit: 1000 })).items,
    ...(await r.orders.listByStatus('COMPLETED', { ...period, limit: 1000 })).items,
  ];
  const quotationIds = paidOrders.map((o) => o.quotationId).filter(Boolean) as string[];
  const quotations = await Promise.all(quotationIds.map((id) => r.quotations.get(id)));
  const lineSum = (codes: string[]) =>
    quotations.reduce((s, q) => s + (q?.lines.filter((l) => codes.includes(l.code)).reduce((a, l) => a + l.amount, 0) ?? 0), 0);
  const shipmentsInPeriod = await r.shipments.countAll(period);

  // Revenue above is what customers actually paid: offers and RootsLocker Credit are already taken off each order.
  // Report them too, so the discounts given are visible and gross sales can be reconciled.
  const offerDiscountsInr = paidOrders.reduce((s, o) => s + (o.offer?.status === 'REDEEMED' ? o.offer.discountInr : 0), 0);
  const creditUsedInr = paidOrders.reduce((s, o) => s + (o.credit?.status === 'REDEEMED' ? o.credit.amountInr : 0), 0);

  // What was spent buying for personal-shopping customers: the shop bill if recorded, else the purchases entered per item.
  const bought = (
    await Promise.all(['PURCHASED', 'RECEIVED', 'COMPLETED'].map((s) => r.shoppingRequests.listByStatus(s, { ...period, limit: 1000 })))
  ).flatMap((p) => p.items);
  const personalShopperPurchasesInr = bought.reduce(
    (s, sr) => s + (sr.priceAdjustment?.actualProductInr ?? sr.items.reduce((a, i) => a + (i.purchase ? i.purchase.unitPrice.amount * i.quantity : 0), 0)),
    0,
  );

  const spent = await expenseTotals(deps, period);
  const overheads = await overheadDashboardTotals(deps, period);
  const claims = await claimDashboardTotals(deps, period);

  return {
    today: {
      newCustomers,
      newShoppingRequests: newRequests,
      packagesReceived: packagesReceivedToday,
      packagesAwaitingInspection: awaitingInspection,
      itemsInLockers: stored,
      consolidationRequests,
      pendingQuotations,
      pendingPayments,
      shipmentsToday,
      openSupportTickets: openTickets,
      giftOrdersToPrepare: giftsToPrepare,
    },
    metrics: {
      range: period,
      revenueInr: paidOrders.reduce((s, o) => s + o.baseAmountInr, 0),
      serviceFeesInr: lineSum(['SERVICE_FEE', 'HANDLING', 'PACKAGING', 'STORAGE']),
      shippingRevenueInr: lineSum(['INTERNATIONAL_SHIPPING']),
      offerDiscountsInr,
      creditUsedInr,
      grossSalesInr: paidOrders.reduce((s, o) => s + o.baseAmountInr, 0) + offerDiscountsInr + creditUsedInr,
      personalShopperPurchasesInr,
      expensesInr: spent.totalInr,
      productSalesInr: paidOrders.filter((o) => o.transactionType === 'STORE_ORDER').reduce((s, o) => s + o.baseAmountInr, 0),
      giftHamperSalesInr: paidOrders.filter((o) => o.transactionType === 'GIFT_HAMPER').reduce((s, o) => s + o.baseAmountInr, 0),
      activeLockers,
      newCustomers: customersInPeriod,
      shipmentVolume: shipmentsInPeriod,
      paidOrders: paidOrders.length,
    },
    overheads,
    claims,
    expenses: { range: period, ...spent, revenueInr: paidOrders.reduce((s, o) => s + o.baseAmountInr, 0), marginAfterOrderCostsInr: paidOrders.reduce((s, o) => s + o.baseAmountInr, 0) - spent.orderCostsInr },
  };
}
