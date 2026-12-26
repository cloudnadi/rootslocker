import { z } from 'zod';
import { EXPENSE_JOB_TYPES, type Permission } from '@rootslocker/shared';
import { requirePermission, type AdminAuth } from '../auth/context';
import { pageParams, Router, type Request } from '../lib/http';
import { parse } from '../lib/validation';
import * as customers from '../services/admin-customers';
import * as accountDeactivation from '../services/account-deactivation';
import * as catalog from '../services/catalog';
import * as configSvc from '../services/config';
import * as content from '../services/content';
import { LEGAL_DEFAULTS } from '../services/legal-defaults';
import { adminActor, type Deps } from '../services/context';
import { adminDashboard } from '../services/dashboard';
import * as locker from '../services/locker';
import * as invoices from '../services/invoices';
import * as walkIn from '../services/walk-in-quotes';
import * as payments from '../services/payments';
import * as recovery from '../services/payment-recovery';
import * as quotations from '../services/quotations';
import { adminQuotationFile } from '../services/quotation-pdf';
import * as shipments from '../services/shipments';
import * as shippingCalculator from '../services/shipping-calculator';
import * as recordDeletion from '../services/record-deletion';
import * as shopping from '../services/shopping';
import * as support from '../services/support';
import * as costing from '../services/costing';
import * as claims from '../services/claims';
import * as identity from '../services/identity';
import * as monthEnd from '../services/month-end';
import * as payroll from '../services/payroll';
import { profitAndLoss } from '../services/reports';
import * as overheads from '../services/overheads';
import * as expenses from '../services/expenses';
import * as gifts from '../services/gifts';
import * as staff from '../services/staff';
import * as shipCheck from '../services/ship-check';
import * as shipAdmin from '../services/ship-check-admin';
import * as shoppingList from '../services/shopping-list';
import { updateExchangeRates } from '../services/exchange-rates';
import * as benefits from '../benefits';

type Req = Request<AdminAuth>;

/**
 * Admin API — served by a separate Lambda behind a separate JWT authorizer (admin user pool).
 * EVERY route declares the permission it needs; RBAC is enforced here, not in the UI.
 */
export function adminRouter(deps: () => Deps) {
  const r = new Router<AdminAuth>();
  const can = (permission: Permission, fn: (req: Req) => Promise<unknown>) => async (req: Req) => {
    requirePermission(req.auth, permission);
    return fn(req);
  };
  /** A route open to anyone holding at least one of these permissions (e.g. to record costs, or to view them). */
  const canAny = (permissions: Permission[], fn: (req: Req) => Promise<unknown>) => async (req: Req) => {
    if (!permissions.some((p) => req.auth.permissions.has(p))) requirePermission(req.auth, permissions[0]!);
    return fn(req);
  };
  const actor = (req: Req) => adminActor(req.auth, req.ip);
  const range = (req: Req) => ({ from: req.query.from || undefined, to: req.query.to || undefined });

  r.get('/admin/me', async (req) => ({ userId: req.auth.userId, email: req.auth.email, roles: req.auth.roles, permissions: [...req.auth.permissions] }));
  // Every staff member can see and rename themselves; the email (sign-in) and roles are changed only under Staff.
  r.get('/admin/me/profile', (req) => staff.myStaffProfile(deps(), actor(req)));
  r.patch('/admin/me/profile', (req) => staff.updateStaffName(deps(), req.auth.userId, req.body, actor(req)));
  r.get('/admin/dashboard', can('dashboard:read', (req) => adminDashboard(deps(), range(req))));

  // Order costs: anyone who records them sees their own; `expenses:view` (finance, auditor) sees everyone's, read-only; `expenses:manage` can remove any.
  r.get('/admin/expenses', canAny(['expenses:write', 'expenses:view'], (req) => expenses.listExpenses(deps(), adminActor(req.auth, req.ip), req.auth.permissions.has('expenses:view'), { ...range(req), category: req.query.category || undefined, scope: req.query.scope || undefined, jobType: req.query.jobType || undefined, jobId: req.query.jobId || undefined, customerId: req.query.customerId || undefined })));
  r.post('/admin/expenses', can('expenses:write', (req) => expenses.recordExpense(deps(), req.body, actor(req))), 201);
  // Staff claims (travel, fuel, ...): everyone submits their own; reviewers approve, reject and mark paid.
  const seesAllClaims = (req: Req) => req.auth.permissions.has('claims:view');
  r.get('/admin/claims', canAny(['claims:submit', 'claims:view'], (req) => claims.listClaims(deps(), adminActor(req.auth, req.ip), seesAllClaims(req), { status: req.query.status || undefined, claimantId: req.query.claimantId || undefined, ...range(req) })));
  r.post('/admin/claims', can('claims:submit', (req) => claims.submitClaim(deps(), req.body, actor(req))), 201);
  r.post('/admin/claims/{id}/cancel', can('claims:submit', (req) => claims.cancelClaim(deps(), req.params.id!, actor(req))));
  r.post('/admin/claims/{id}/receipts/presign', can('claims:submit', (req) => claims.presignClaimReceipt(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/claims/{id}/receipts', can('claims:submit', (req) => claims.confirmClaimReceipt(deps(), req.params.id!, req.body, actor(req))), 201);
  r.post('/admin/claims/{id}/approve', can('claims:review', (req) => claims.decideClaim(deps(), req.params.id!, 'APPROVED', req.body, actor(req))));
  r.post('/admin/claims/{id}/reject', can('claims:review', (req) => claims.decideClaim(deps(), req.params.id!, 'REJECTED', req.body, actor(req))));
  r.post('/admin/claims/{id}/pay', can('claims:review', (req) => claims.payClaim(deps(), req.params.id!, req.body, actor(req))));

  // Payroll register (Super Admin and Finance): a record of pay, not a payroll calculator.
  r.get('/admin/payroll/staff', can('payroll:manage', () => payroll.payrollStaff(deps())));
  r.get('/admin/payroll', can('payroll:view', (req) => payroll.listPayroll(deps(), { period: req.query.period || undefined, staffId: req.query.staffId || undefined, ...range(req), includeVoided: req.query.includeVoided === '1' })));
  r.post('/admin/payroll', can('payroll:manage', (req) => payroll.recordPayroll(deps(), req.body, actor(req))), 201);
  r.post('/admin/payroll/{id}/void', can('payroll:manage', (req) => payroll.voidPayroll(deps(), req.params.id!, req.body, actor(req))));
  // Profit and loss: income against all recorded costs, optionally month by month.
  r.get('/admin/reports/profit-loss', can('reports:finance', (req) => profitAndLoss(deps(), range(req), req.query.byMonth === '1', req.auth.permissions.has('payroll:view'))));

  // Company overheads (packing materials, rent, ...): a separate ledger from order costs.
  const seesAllOverheads = (req: Req) => req.auth.permissions.has('overheads:view');
  const managesOverheads = (req: Req) => req.auth.permissions.has('overheads:manage');
  r.get('/admin/overheads', canAny(['overheads:write', 'overheads:view'], (req) => overheads.listOverheads(deps(), adminActor(req.auth, req.ip), seesAllOverheads(req), { ...range(req), category: req.query.category || undefined, vendor: req.query.vendor || undefined, includeVoided: req.query.includeVoided === '1' })));
  r.post('/admin/overheads', can('overheads:write', (req) => overheads.recordOverhead(deps(), req.body, actor(req))), 201);
  r.post('/admin/overheads/{id}/void', can('overheads:write', (req) => overheads.voidOverhead(deps(), req.params.id!, req.body, actor(req), managesOverheads(req))));
  r.post('/admin/overheads/{id}/receipts/presign', can('overheads:write', (req) => overheads.presignReceipt(deps(), req.params.id!, req.body, actor(req), managesOverheads(req))));
  r.post('/admin/overheads/{id}/receipts', can('overheads:write', (req) => overheads.confirmReceipt(deps(), req.params.id!, req.body, actor(req), managesOverheads(req))), 201);

  // Month-end close: lock a month's finance records once it is reported. Viewing: anyone who sees the finance reports.
  const seesPayroll = (req: Req) => req.auth.permissions.has('payroll:view');
  // Which months are closed, so the ledger pages can mark locked entries before anyone tries to change them. No figures.
  r.get('/admin/books/closed-months', canAny(['reports:finance', 'expenses:write', 'expenses:view', 'overheads:write', 'overheads:view', 'claims:submit', 'claims:view', 'payroll:view', 'payroll:manage'], () => monthEnd.closedMonths(deps())));
  r.get('/admin/books/months', can('reports:finance', (req) => monthEnd.listMonths(deps(), seesPayroll(req))));
  r.get('/admin/books/months/{month}/check', can('reports:finance', (req) => monthEnd.checkMonth(deps(), req.params.month!, seesPayroll(req))));
  r.get('/admin/books/months/{month}/preview', can('books:close', (req) => monthEnd.previewClose(deps(), req.params.month!)));
  r.post('/admin/books/months/{month}/close', can('books:close', (req) => monthEnd.closeMonth(deps(), req.params.month!, req.body, actor(req))));
  r.post('/admin/books/months/{month}/reopen', can('books:reopen', (req) => monthEnd.reopenMonth(deps(), req.params.month!, req.body, actor(req))));

  // Order costing: income against cost for each job and customer. Finance view; never exposed to customers.
  r.get('/admin/costing', can('expenses:view', (req) => costing.costingOverview(deps(), range(req))));
  r.get('/admin/customers/{id}/costing', can('expenses:view', (req) => costing.customerCosting(deps(), req.params.id!)));
  r.get('/admin/costing/{jobType}/{jobId}', can('expenses:view', (req) => costing.jobCosting(deps(), parse(z.enum(EXPENSE_JOB_TYPES), req.params.jobType), req.params.jobId!)));
  r.delete('/admin/expenses/{id}', can('expenses:write', (req) => expenses.deleteExpense(deps(), req.params.id!, actor(req), req.auth.permissions.has('expenses:manage'))));

  // Offers and discount codes (benefits module)
  r.get('/admin/offers', can('offers:read', () => benefits.listOffers(deps())));
  r.get('/admin/offers/{id}', can('offers:read', (req) => benefits.getOffer(deps(), req.params.id!)));
  r.post('/admin/offers', can('offers:manage', (req) => benefits.createOffer(deps(), req.body, actor(req))), 201);
  r.put('/admin/offers/{id}', can('offers:manage', (req) => benefits.updateOffer(deps(), req.params.id!, req.body, actor(req))));
  // RootsLocker Credit
  r.get('/admin/customers/{id}/rewards', can('rewards:read', (req) => benefits.customerRewards(deps(), req.params.id!)));
  r.post('/admin/customers/{id}/rewards/adjustments', can('rewards:adjust', (req) => benefits.adjustCredit(deps(), req.params.id!, req.body, actor(req), req.auth.permissions.has('rewards:adjust_large'))), 201);
  r.get('/admin/referrals', can('rewards:read', () => benefits.listReferrals(deps())));
  r.post('/admin/referrals/{id}/review', can('rewards:adjust', (req) => benefits.reviewReferral(deps(), req.params.id!, req.body, actor(req))));
  r.get('/admin/rewards/report', can('rewards:read', (req) => benefits.creditReport(deps(), String(req.query.from ?? '2000-01-01'), String(req.query.to ?? '9999-12-31'))));
  r.get('/admin/welcome-offer', can('offers:read', () => benefits.welcomeOverview(deps())));
  r.post('/admin/welcome-offer/existing', can('offers:manage', (req) => benefits.startWelcomeForExisting(deps(), req.body, actor(req))));
  r.get('/admin/new-year-offer', can('offers:read', () => benefits.newYearOverview(deps())));
  r.post('/admin/new-year-offer/send', can('offers:manage', (req) => benefits.sendNewYearOffer(deps(), req.body, actor(req))));
  r.post('/admin/new-year-offer/test', can('offers:manage', (req) => benefits.testNewYearOffer(deps(), actor(req))));
  r.get('/admin/offers/{id}/codes', can('offers:read', (req) => benefits.listPersonalCodes(deps(), req.params.id!)));
  r.post('/admin/offers/{id}/codes', can('offers:manage', (req) => benefits.generatePersonalCodes(deps(), req.params.id!, req.body, actor(req))), 201);

  // Customers
  // Customers' government-ID uploads: the review queue. Opening one returns short-lived document links and is audited.
  r.get('/admin/identity-verifications', can('identity:review', (req) => identity.listIdentityVerifications(deps(), { status: req.query.status || undefined, customerId: req.query.customerId || undefined })));
  r.get('/admin/identity-verifications/{id}', can('identity:review', (req) => identity.getIdentityVerification(deps(), req.params.id!, actor(req))));
  r.post('/admin/identity-verifications/{id}/approve', can('identity:review', (req) => identity.decideIdentityVerification(deps(), req.params.id!, 'VERIFIED', req.body, actor(req))));
  r.post('/admin/identity-verifications/{id}/reject', can('identity:review', (req) => identity.decideIdentityVerification(deps(), req.params.id!, 'REJECTED', req.body, actor(req))));
  r.get('/admin/customers', can('customers:read', (req) => customers.searchCustomers(deps(), { q: req.query.q, ...pageParams(req.query) })));
  r.get('/admin/customers/export', can('customers:export', (req) => customers.exportCustomerContacts(deps(), actor(req))));
  // Staff register an account for a customer; the customer is emailed a temporary password and chooses their own at first sign-in.
  r.post('/admin/customers', can('customers:register', (req) => customers.adminRegisterCustomer(deps(), req.body, actor(req))), 201);
  r.post('/admin/customers/{id}/temporary-password', can('customers:register', (req) => customers.adminSendCustomerTemporaryPassword(deps(), req.params.id!, actor(req))));
  r.get('/admin/customers/{id}', can('customers:read', (req) => customers.getCustomer360(deps(), req.params.id!)));
  r.patch('/admin/customers/{id}/profile', can('customers:edit_profile', (req) => customers.adminUpdateCustomerProfile(deps(), req.params.id!, req.body, actor(req))));
  // Addresses: same rules as the customer's own form, plus a reason for the audit log. Delete is a POST so it can carry the reason.
  r.post('/admin/customers/{id}/addresses', can('customers:edit_profile', (req) => customers.adminCreateAddress(deps(), req.params.id!, req.body, actor(req))), 201);
  r.patch('/admin/customers/{id}/addresses/{addressId}', can('customers:edit_profile', (req) => customers.adminUpdateAddress(deps(), req.params.id!, req.params.addressId!, req.body, actor(req))));
  r.post('/admin/customers/{id}/addresses/{addressId}/delete', can('customers:edit_profile', (req) => customers.adminDeleteAddress(deps(), req.params.id!, req.params.addressId!, req.body, actor(req))));
  r.post('/admin/customers/{id}/suspend', can('customers:write', (req) => customers.setCustomerStatus(deps(), req.params.id!, 'SUSPENDED', req.body, actor(req))));
  r.post('/admin/customers/{id}/reactivate', can('customers:write', (req) => customers.setCustomerStatus(deps(), req.params.id!, 'ACTIVE', req.body, actor(req))));
  r.get('/admin/customers/{id}/deactivation', can('customers:deactivate', (req) => accountDeactivation.deactivationCheck(deps(), req.params.id!)));
  r.post('/admin/customers/{id}/deactivate', can('customers:deactivate', (req) => accountDeactivation.adminDeactivateCustomer(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/customers/{id}/reactivate-account', can('customers:deactivate', (req) => accountDeactivation.adminReactivateCustomer(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/customers/{id}/notes', can('customers:write', (req) => customers.addCustomerNote(deps(), req.params.id!, req.body, actor(req))), 201);

  // Lockers & items
  r.get('/admin/lockers', can('lockers:read', (req) => deps().repos.lockers.listAll(pageParams(req.query))));
  r.get('/admin/lockers/{id}', can('lockers:read', async (req) => {
    const l = await deps().repos.lockers.getOrThrow(req.params.id!, 'Locker');
    const [items, customer] = await Promise.all([deps().repos.items.listAllByOwner(l.userId), deps().repos.users.get(l.userId)]);
    return { locker: l, customer, items: items.filter((i) => i.lockerId === l.lockerId) };
  }));
  r.post('/admin/lockers', can('lockers:write', (req) => locker.adminCreateLocker(deps(), req.body, actor(req))), 201);
  r.get('/admin/locker-items', can('lockers:read', (req) =>
    req.query.status ? deps().repos.items.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.items.listAll(pageParams(req.query)),
  ));
  r.get('/admin/locker-items/{id}', can('lockers:read', async (req) => {
    const item = await deps().repos.items.getOrThrow(req.params.id!, 'Item');
    const [photos, auditTrail] = await Promise.all([locker.getItemPhotoUrls(deps(), item), deps().repos.audit.forEntity('LOCKER_ITEM', item.id)]);
    return { ...item, photoUrls: photos, audit: auditTrail };
  }));
  // Staff registering expected packages (e.g. a pickup we arranged) for a customer.
  r.post('/admin/customers/{id}/packages', can('packages:create_on_behalf', (req) => locker.adminRegisterExpectedPackages(deps(), { ...(req.body as object), customerId: req.params.id }, actor(req))), 201);
  r.post('/admin/locker-items', can('lockers:write', (req) => locker.receivePackage(deps(), req.body, actor(req))), 201);
  r.patch('/admin/locker-items/{id}', can('lockers:write', (req) => locker.adminUpdateItem(deps(), req.params.id!, req.body, actor(req))));
  // Delete a package registered by mistake (Super Admin): preview first, then confirm with a reason.
  r.get('/admin/locker-items/{id}/deletion-preview', can('records:delete', (req) => recordDeletion.previewItemDeletion(deps(), req.params.id!)));
  r.post('/admin/locker-items/{id}/delete', can('records:delete', (req) => recordDeletion.deleteLockerItem(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/locker-items/{id}/ship-check', can('lockers:write', (req) => locker.adminRecheckLockerItem(deps(), req.params.id!, actor(req))));
  r.post('/admin/locker-items/{id}/ship-check/review', can('lockers:write', (req) => locker.adminReviewLockerItemCheck(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/lockers/{lockerId}/photos/upload-url', can('lockers:write', (req) => locker.presignReceivePhoto(deps(), req.params.lockerId!, req.body)));
  r.post('/admin/locker-items/{id}/photos/upload-url', can('lockers:write', (req) => locker.presignItemPhoto(deps(), req.params.id!, req.body)));
  r.post('/admin/locker-items/{id}/photos', can('lockers:write', (req) => locker.confirmItemPhoto(deps(), req.params.id!, req.body, actor(req))), 201);

  // Shopping requests
  r.get('/admin/shopping-requests', can('shopping:read', (req) =>
    req.query.status ? deps().repos.shoppingRequests.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.shoppingRequests.listAll(pageParams(req.query)),
  ));
  // Staff registering a request for a customer who contacted us another way (images go under the customer's own prefix).
  r.post('/admin/shopping-requests/on-behalf', can('shopping:create_on_behalf', (req) => shopping.adminCreateRequestForCustomer(deps(), req.body, actor(req), req.auth.roles)), 201);
  r.post('/admin/customers/{id}/uploads/reference-image', can('shopping:create_on_behalf', (req) => shopping.adminPresignReferenceImage(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/customers/{id}/uploads/verify', can('shopping:create_on_behalf', (req) => shopping.adminVerifyReferenceImage(deps(), req.params.id!, req.body)));
  r.get('/admin/shopping-requests/{id}', can('shopping:read', (req) => shopping.adminGetRequest(deps(), req.params.id!)));
  r.patch('/admin/shopping-requests/{id}', can('shopping:write', (req) => shopping.adminUpdateRequest(deps(), req.params.id!, req.body, actor(req))));
  // After purchase: the shop's invoices and photos for the customer, and the shop bill against the quote.
  r.post('/admin/shopping-requests/{id}/purchase-documents/presign', can('shopping:write', (req) => shopping.presignPurchaseDocument(deps(), req.params.id!, req.body)));
  r.post('/admin/shopping-requests/{id}/purchase-documents', can('shopping:write', (req) => shopping.confirmPurchaseDocument(deps(), req.params.id!, req.body, actor(req))));
  r.delete('/admin/shopping-requests/{id}/purchase-documents/{docId}', can('shopping:write', (req) => shopping.removePurchaseDocument(deps(), req.params.id!, req.params.docId!, actor(req))));
  r.put('/admin/shopping-requests/{id}/actual-price', can('shopping:write', (req) => shopping.recordActualPrice(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/shopping-requests/{id}/items/{itemId}/ship-check', can('shopping:write', (req) => shopping.adminRecheckItem(deps(), req.params.id!, req.params.itemId!, actor(req))));
  r.post('/admin/shopping-requests/{id}/items/{itemId}/ship-check/review', can('shopping:write', (req) => shopping.adminReviewItemCheck(deps(), req.params.id!, req.params.itemId!, req.body, actor(req))));

  // Quotations
  r.get('/admin/quotations', can('quotations:write', (req) =>
    req.query.status ? deps().repos.quotations.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.quotations.listAll(pageParams(req.query)),
  ));
  // Staff shipping cost calculator: every applicable service, toggled on or off, with GST; and a PDF of the quote.
  r.post('/admin/shipping-calculator', can('calculator:use', (req) => shippingCalculator.calculateShippingCost(deps(), req.body)));
  r.post('/admin/shipping-calculator/pdf', can('calculator:use', (req) => shippingCalculator.shippingQuotePdf(deps(), req.body, actor(req))));
  r.post('/admin/quotations/preview', can('quotations:write', (req) => quotations.previewQuotation(deps(), req.body)));
  r.post('/admin/quotations', can('quotations:write', (req) => quotations.createQuotation(deps(), req.body, actor(req))), 201);
  r.get('/admin/quotations/{id}', can('quotations:write', (req) => quotations.getAdminQuotationDetail(deps(), req.params.id!)));
  r.get('/admin/quotations/{id}/pdf', can('quotations:write', (req) => adminQuotationFile(deps(), req.params.id!)));
  r.post('/admin/quotations/{id}/send', can('quotations:write', (req) => quotations.sendQuotation(deps(), req.params.id!, actor(req))));
  r.post('/admin/quotations/{id}/cancel', can('quotations:write', (req) => quotations.cancelQuotation(deps(), req.params.id!, actor(req))));
  // Approve a sent quotation for a customer who agreed or paid outside the website; recording the money needs payments:write.
  r.post('/admin/quotations/{id}/approval-preview', can('quotations:approve_on_behalf', (req) => quotations.previewApprovalOnBehalf(deps(), req.params.id!, req.body)));
  r.post('/admin/quotations/{id}/approve-on-behalf', can('quotations:approve_on_behalf', (req) => quotations.approveQuotationOnBehalf(deps(), req.params.id!, req.body, actor(req), req.auth.permissions.has('payments:write'))));
  r.get('/admin/quotations/{id}/deletion-preview', can('records:delete', (req) => recordDeletion.previewQuotationDeletion(deps(), req.params.id!)));
  r.post('/admin/quotations/{id}/delete', can('records:delete', (req) => recordDeletion.deleteQuotation(deps(), req.params.id!, req.body, actor(req))));

  // Shipments
  r.get('/admin/shipments', can('shipments:read', (req) =>
    req.query.status ? deps().repos.shipments.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.shipments.listAll(pageParams(req.query)),
  ));
  r.get('/admin/shipments/{id}', can('shipments:read', async (req) => {
    const s = await deps().repos.shipments.getOrThrow(req.params.id!, 'Shipment');
    const [detail, customer, quotes, statusBlockers, linked] = await Promise.all([
      shipments.getShipmentDetail(deps(), s),
      deps().repos.users.get(s.userId),
      deps().repos.quotations.listAllByOwner(s.userId),
      shipments.shipmentStatusBlockers(deps(), s),
      req.auth.permissions.has('shopping:read') ? shopping.linkedShoppingRequests(deps(), s) : [],
    ]);
    return { ...detail, customer, quotations: quotes.filter((q) => q.subjectId === s.id), statusBlockers, shoppingRequests: linked };
  }));
  r.get('/admin/shipments/{id}/label', can('shipments:read', async (req) => shipments.shipmentLabel(deps(), await deps().repos.shipments.getOrThrow(req.params.id!, 'Shipment'))));
  r.post('/admin/shipments/on-behalf', can('shipments:create_on_behalf', (req) => shipments.adminCreateShipmentForCustomer(deps(), req.body, actor(req))), 201);
  r.post('/admin/customers/{id}/shipping-estimate', can('shipments:create_on_behalf', (req) => shipments.estimateSelection(deps(), req.params.id!, req.body)));
  r.patch('/admin/shipments/{id}', can('shipments:write', (req) => shipments.adminUpdateShipment(deps(), req.params.id!, req.body, actor(req))));
  // Delete a shipment request created by mistake (Super Admin), before any payment: preview first, then confirm.
  r.get('/admin/shipments/{id}/deletion-preview', can('records:delete', (req) => recordDeletion.previewShipmentDeletion(deps(), req.params.id!)));
  r.post('/admin/shipments/{id}/delete', can('records:delete', (req) => recordDeletion.deleteShipment(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/shipments/{id}/tracking-events', can('shipments:write', (req) => shipments.adminAddTrackingEvent(deps(), req.params.id!, req.body, actor(req))), 201);
  r.get('/admin/carriers', can('shipments:read', async () => (await deps().repos.config.get()).carriers));

  // Gift hampers (packing & delivery handled by operations)
  r.get('/admin/gift-orders', can('shipments:read', (req) =>
    req.query.status ? deps().repos.giftOrders.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.giftOrders.listAll(pageParams(req.query)),
  ));
  r.get('/admin/gift-orders/{id}', can('shipments:read', (req) => gifts.adminGetGift(deps(), req.params.id!)));
  r.patch('/admin/gift-orders/{id}', can('shipments:write', (req) => gifts.adminUpdateGift(deps(), req.params.id!, req.body, actor(req))));

  // Payments
  r.get('/admin/payments', can('payments:read', (req) =>
    req.query.status ? deps().repos.payments.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.payments.listAll(pageParams(req.query)),
  ));
  r.get('/admin/invoices', can('payments:read', (req) => invoices.listInvoices(deps(), pageParams(req.query))));
  r.get('/admin/invoices/{id}/pdf', can('payments:read', (req) => invoices.adminInvoiceFile(deps(), req.params.id!)));
  // Walk-in quotes: a quote with a payment link for a customer who may have no account (pickup and delivery, shipping
  // within India); the GST invoice is issued when it is paid online or staff record a payment taken in person.
  const walkInRead = ['invoices:create_walk_in', 'payments:read'] as Permission[];
  r.get('/admin/walk-in-quotes', canAny(walkInRead, (req) => walkIn.listWalkInQuotes(deps(), { ...pageParams(req.query), status: req.query.status || undefined })));
  r.post('/admin/walk-in-quotes', can('invoices:create_walk_in', (req) => walkIn.createWalkInQuote(deps(), req.body, actor(req))), 201);
  r.get('/admin/walk-in-quotes/{id}', canAny(walkInRead, (req) => walkIn.getWalkInQuote(deps(), req.params.id!)));
  r.post('/admin/walk-in-quotes/{id}/send', can('invoices:create_walk_in', (req) => walkIn.resendWalkInQuote(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/walk-in-quotes/{id}/cancel', can('invoices:create_walk_in', (req) => walkIn.cancelWalkInQuote(deps(), req.params.id!, actor(req))));
  r.post('/admin/walk-in-quotes/{id}/record-payment', can('invoices:create_walk_in', (req) => walkIn.recordWalkInPayment(deps(), req.params.id!, req.body, actor(req))));
  r.get('/admin/walk-in-quotes/{id}/invoice', canAny(walkInRead, (req) => walkIn.walkInQuoteInvoiceFile(deps(), req.params.id!)));
  r.get('/admin/orders', can('payments:read', (req) => deps().repos.orders.listAll(pageParams(req.query))));
  r.post('/admin/payments/{id}/record', can('payments:write', (req) => payments.recordPayment(deps(), req.params.id!, req.body, actor(req))));
  // Payment recovery: unpaid orders with no payment or a failed one (Admin → Payments → Needs attention).
  r.get('/admin/payment-issues', can('payments:read', () => recovery.listPaymentIssues(deps())));
  r.post('/admin/orders/{id}/start-payment', can('payments:write', (req) => recovery.adminStartPayment(deps(), req.params.id!, actor(req), req.body)));
  r.post('/admin/orders/{id}/reopen-quotation', can('payments:write', (req) => recovery.adminReopenQuotation(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/refunds', can('refunds:write', (req) => payments.createRefund(deps(), req.body, actor(req))), 201);

  // Support
  r.get('/admin/support/tickets', can('support:read', (req) =>
    req.query.status ? deps().repos.tickets.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.tickets.listAll(pageParams(req.query)),
  ));
  r.get('/admin/support/tickets/{id}', can('support:read', (req) => support.adminGetTicket(deps(), req.params.id!)));
  r.post('/admin/support/tickets/{id}/messages', can('support:write', (req) => support.adminReply(deps(), req.params.id!, req.body, actor(req))), 201);
  r.patch('/admin/support/tickets/{id}', can('support:write', (req) => support.adminUpdateTicket(deps(), req.params.id!, req.body, actor(req))));

  // Catalog
  r.get('/admin/products', can('catalog:write', (req) =>
    req.query.status ? deps().repos.products.listByStatus(req.query.status, pageParams(req.query)) : deps().repos.products.listAll(pageParams(req.query)),
  ));
  r.get('/admin/products/{id}', can('catalog:write', (req) => deps().repos.products.getOrThrow(req.params.id!, 'Product')));
  r.post('/admin/products', can('catalog:write', (req) => catalog.createProduct(deps(), req.body, actor(req))), 201);
  r.patch('/admin/products/{id}', can('catalog:write', (req) => catalog.updateProduct(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/products/{id}/images/upload-url', can('catalog:write', (req) => catalog.presignProductImage(deps(), req.params.id!, req.body)));
  r.get('/admin/categories', can('catalog:write', async () => ({ items: await catalog.listCategories(deps()) })));
  r.put('/admin/categories', can('catalog:write', (req) => catalog.upsertCategory(deps(), req.body, actor(req))));

  // Content
  r.get('/admin/content', can('content:write', async () => ({ items: await content.listContent(deps()), managedSlugs: content.MANAGED_SLUGS, defaultSlugs: Object.keys(LEGAL_DEFAULTS) })));
  r.get('/admin/content/{slug}', can('content:write', (req) => content.getEditableContent(deps(), req.params.slug!)));
  r.put('/admin/content/{slug}', can('content:write', (req) => content.upsertContent(deps(), req.params.slug!, req.body, actor(req))));

  // Staff (admin user pool) — Super Admin only
  r.get('/admin/staff', can('staff:manage', () => staff.listStaff(deps())));
  r.post('/admin/staff', can('staff:manage', (req) => staff.inviteStaff(deps(), req.body, actor(req))), 201);
  r.patch('/admin/staff/{id}', can('staff:manage', (req) => staff.updateStaffName(deps(), req.params.id!, req.body, actor(req))));
  r.put('/admin/staff/{id}/roles', can('staff:manage', (req) => staff.updateStaffRoles(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/staff/{id}/disable', can('staff:manage', (req) => staff.setStaffEnabled(deps(), req.params.id!, false, actor(req))));
  r.post('/admin/staff/{id}/enable', can('staff:manage', (req) => staff.setStaffEnabled(deps(), req.params.id!, true, actor(req))));
  r.post('/admin/staff/{id}/temporary-password', can('staff:manage', (req) => staff.sendStaffTemporaryPassword(deps(), req.params.id!, actor(req))));

  // Configuration
  r.post('/admin/config/exchange-rates/refresh', can('config:write', (req) => updateExchangeRates(deps(), deps().fx, { actor: actor(req), manual: true })));
  // "Can I ship this?" — rules and reference data, verification lists, import/export, search log
  const sc = (fn: (req: Req) => Promise<unknown>) => can('shipcheck:manage', fn);
  r.get('/admin/ship-check/data', sc(() => shipAdmin.adminOverview(deps())));
  r.post('/admin/ship-check/rules', sc((req) => shipAdmin.createRule(deps(), req.body, actor(req))), 201);
  r.put('/admin/ship-check/rules/{id}', sc((req) => shipAdmin.updateRule(deps(), req.params.id!, req.body, actor(req))));
  r.post('/admin/ship-check/rules/{id}/verify', sc((req) => shipAdmin.verifyRule(deps(), req.params.id!, req.body, actor(req))));
  r.delete('/admin/ship-check/rules/{id}', sc((req) => shipAdmin.deleteRule(deps(), req.params.id!, actor(req))));
  r.get('/admin/ship-check/to-verify', sc(async () => ({ items: await shipAdmin.rulesToVerify(deps()) })));
  r.get('/admin/ship-check/to-reverify', sc(async () => ({ items: await shipAdmin.rulesToReverify(deps()) })));
  r.put('/admin/ship-check/categories', sc((req) => shipAdmin.upsertCategory(deps(), req.body, actor(req))));
  r.delete('/admin/ship-check/categories/{id}', sc((req) => shipAdmin.deleteCategory(deps(), req.params.id!, actor(req))));
  r.put('/admin/ship-check/destinations', sc((req) => shipAdmin.upsertDestination(deps(), req.body, actor(req))));
  r.delete('/admin/ship-check/destinations/{code}', sc((req) => shipAdmin.deleteDestination(deps(), req.params.code!, actor(req))));
  r.put('/admin/ship-check/eu-members', sc((req) => shipAdmin.setEuMembers(deps(), req.body, actor(req))));
  r.put('/admin/ship-check/notices', sc((req) => shipAdmin.upsertNotice(deps(), req.body, actor(req))));
  r.delete('/admin/ship-check/notices/{id}', sc((req) => shipAdmin.deleteNotice(deps(), req.params.id!, actor(req))));
  r.put('/admin/ship-check/sources', sc((req) => shipAdmin.upsertSource(deps(), req.body, actor(req))));
  r.delete('/admin/ship-check/sources/{key}', sc((req) => shipAdmin.deleteSource(deps(), req.params.key!, actor(req))));
  r.get('/admin/ship-check/export', sc(() => shipAdmin.exportDataset(deps())));
  r.post('/admin/ship-check/import', sc(async (req) => {
    const body = parse(z.object({ dataset: z.unknown(), mode: z.enum(['merge', 'add-missing']).default('merge') }), req.body);
    return shipAdmin.importDataset(deps(), body.dataset, body.mode, actor(req));
  }));
  r.post('/admin/ship-check/load-starter', sc((req) => shipAdmin.loadStarterDataset(deps(), actor(req))));
  r.get('/admin/ship-check/log', sc((req) => shipCheck.searchLogSummary(deps(), Number(req.query.days ?? 30) || 30)));
  r.post('/admin/ship-check/test', sc((req) => shipCheck.previewCheck(deps(), req.body)));
  // Shopping-list items across customers: flagged items and the review queue for ❓ requested items.
  r.get('/admin/ship-check/items', can('shopping:read', async (req) => ({ items: await shoppingList.listFlaggedItems(deps(), { status: req.query.status, destination: req.query.destination, queue: req.query.queue === '1' }) })));
  r.post('/admin/ship-check/items/{id}/review', can('shopping:write', (req) => shoppingList.reviewListItem(deps(), req.params.id!, req.body, actor(req))));

  r.get('/admin/config', can('config:read', () => configSvc.getConfig(deps())));
  r.put('/admin/config', can('config:write', (req) => configSvc.updateConfig(deps(), req.body, actor(req))));

  // Audit
  r.get('/admin/audit', can('audit:read', async (req) => {
    const q = parse(z.object({ entityType: z.string().optional(), entityId: z.string().optional(), limit: z.coerce.number().optional(), cursor: z.string().optional() }), req.query);
    if (q.entityType && q.entityId) return { items: await deps().repos.audit.forEntity(q.entityType, q.entityId) };
    return deps().repos.audit.recent({ limit: q.limit, cursor: q.cursor });
  }));

  return r;
}
