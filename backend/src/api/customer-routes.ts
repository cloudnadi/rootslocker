import type { CustomerAuth } from '../auth/context';
import { Router, type Request } from '../lib/http';
import { actorFrom, type Deps } from '../services/context';
import { customerDashboard } from '../services/dashboard';
import * as locker from '../services/locker';
import { markAllRead, markRead } from '../services/notifications';
import * as invoices from '../services/invoices';
import * as receipts from '../services/receipts';
import * as payments from '../services/payments';
import * as profile from '../services/profile';
import * as quotations from '../services/quotations';
import * as shipments from '../services/shipments';
import * as shopping from '../services/shopping';
import * as shipCheck from '../services/ship-check';
import * as shoppingList from '../services/shopping-list';
import { badRequest } from '../lib/errors';
import * as support from '../services/support';
import * as gifts from '../services/gifts';
import * as uploads from '../services/uploads';
import * as identity from '../services/identity';
import * as accountDeactivation from '../services/account-deactivation';
import { checkoutPreview } from '../services/checkout-preview';
import { cancelOwnUnpaidOrder, changeOrderOffer } from '../services/offer-holds';
import { attachReferral, myReferrals, myRewards } from '../benefits';
import { rewardsSettings } from '@rootslocker/shared';

type Req = Request<CustomerAuth>;

/**
 * Customer API — every route is scoped to the caller's own `userId` taken from the verified
 * token. Records owned by other customers are reported as 404 (never 403) so their existence
 * is not revealed.
 */
export function customerRouter(deps: () => Deps) {
  const r = new Router<CustomerAuth>();
  const uid = (req: Req) => req.auth.userId;
  const actor = (req: Req) => actorFrom(req.auth, req.ip);
  /** Mutations require an ACTIVE (non-suspended) profile. */
  const active = (fn: (req: Req) => Promise<unknown>) => async (req: Req) => {
    await profile.getActiveProfile(deps(), uid(req));
    return fn(req);
  };

  // A deactivated account can do nothing here, not even read (Cognito also refuses its sign-in; this covers a token issued
  // just before, and local runs).
  r.before((req) => accountDeactivation.assertNotDeactivated(deps(), uid(req)));

  r.post('/auth/profile', (req) => profile.ensureProfile(deps(), { userId: uid(req), email: req.auth.email }, req.body, actor(req)), 201);
  r.get('/me', async (req) => {
    const p = await deps().repos.users.get(uid(req));
    // Whether RootsLocker Credit is switched on, so the account menu shows Rewards only then.
    const rewardsEnabled = rewardsSettings(await deps().repos.config.get()).enabled;
    return { profile: p ?? null, needsProfile: !p, rewardsEnabled };
  });
  r.patch('/me', (req) => profile.updateProfile(deps(), uid(req), req.body, actor(req)));
  r.get('/me/rewards', (req) => myRewards(deps(), uid(req)));
  r.get('/me/referrals', (req) => myReferrals(deps(), uid(req)));
  r.post('/me/referrals', active((req) => attachReferral(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/dashboard', (req) => customerDashboard(deps(), uid(req)));
  // Deactivating your own account: what is still open, then the deactivation itself (refused while anything is open).
  r.get('/me/deactivation', (req) => accountDeactivation.deactivationCheck(deps(), uid(req)));
  r.post('/me/deactivate', (req) => accountDeactivation.deactivateOwnAccount(deps(), uid(req), req.body, actor(req)));

  // Profile verification with a government ID (optional; staff review it).
  r.get('/me/identity', (req) => identity.myIdentityVerification(deps(), uid(req)));
  r.post('/me/identity/uploads', active((req) => identity.presignIdDocument(deps(), uid(req), req.body)));
  r.post('/me/identity', active((req) => identity.submitIdentityVerification(deps(), uid(req), req.body, actor(req))), 201);
  r.post('/me/identity/withdraw', active((req) => identity.withdrawIdentityVerification(deps(), uid(req), actor(req))));
  r.get('/me/addresses', async (req) => ({ items: await profile.listAddresses(deps(), uid(req)) }));
  r.post('/me/addresses', active((req) => profile.createAddress(deps(), uid(req), req.body)), 201);
  r.patch('/me/addresses/{id}', active((req) => profile.updateAddress(deps(), uid(req), req.params.id!, req.body)));
  r.delete('/me/addresses/{id}', active((req) => profile.deleteAddress(deps(), uid(req), req.params.id!)));

  r.get('/me/locker', (req) => locker.getCustomerLocker(deps(), uid(req)));
  r.get('/me/locker/items', async (req) => ({ items: await locker.listCustomerItems(deps(), uid(req), req.query.status) }));
  r.get('/me/locker/items/{id}', (req) => locker.getCustomerItem(deps(), uid(req), req.params.id!));
  r.get('/me/locker/items/{id}/photos', async (req) => {
    const item = await deps().repos.items.getOwned(req.params.id!, uid(req), 'Item');
    return { items: await locker.getItemPhotoUrls(deps(), item) };
  });
  r.post('/me/uploads/invoice', active((req) => locker.presignInvoice(deps(), uid(req), req.body)));
  r.post('/me/packages/bulk', active((req) => locker.registerExpectedPackages(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/locker/items/{id}/invoice', (req) => locker.getItemInvoiceUrl(deps(), uid(req), req.params.id!));
  r.post('/me/packages', active((req) => locker.registerExpectedPackage(deps(), uid(req), req.body, actor(req))), 201);
  r.post('/me/packages/{id}/cancel', active((req) => locker.cancelExpectedPackage(deps(), uid(req), req.params.id!, actor(req))));

  // "Can I ship this?": the shopping list (checked in the background) and one-off checks for
  // shopping-request forms and expected packages. Classification is limited per customer and per IP.
  const who = (req: Req) => [{ kind: 'customer' as const, userId: uid(req) }, { kind: 'ip' as const, ip: req.ip }];
  const destinationFor = async (req: Req) => {
    const d = await shipCheck.customerDestination(deps(), uid(req));
    if (!d.destination && !d.suggested) throw badRequest('Choose where you ship to first');
    return d.destination ?? d.suggested;
  };
  r.get('/me/ship-check/destination', async (req) => shipCheck.customerDestination(deps(), uid(req)));
  r.put('/me/ship-check/destination', active((req) => shoppingList.setDestination(deps(), uid(req), req.body)));
  r.post('/me/ship-check/classify', active(async (req) => { shipCheck.validateQuantity(req.body); return shipCheck.classifyProduct(deps(), { ...(req.body as object), destination: await destinationFor(req) }, who(req), shipCheck.channelOf(req.query.context)); }));
  r.post('/me/ship-check/check', active(async (req) => { shipCheck.validateQuantity(req.body); return shipCheck.checkSelection(deps(), { ...(req.body as object), destination: await destinationFor(req) }, shipCheck.channelOf(req.query.context)); }));
  r.get('/me/shopping-list', (req) => shoppingList.getShoppingList(deps(), uid(req)));
  r.post('/me/shopping-list/items', active((req) => shoppingList.addListItem(deps(), uid(req), req.body, who(req))), 201);
  r.patch('/me/shopping-list/items/{id}', active((req) => shoppingList.updateListItem(deps(), uid(req), req.params.id!, req.body)));
  r.delete('/me/shopping-list/items/{id}', active((req) => shoppingList.deleteListItem(deps(), uid(req), req.params.id!)));
  r.post('/me/shopping-list/check-all', active(async (req) => { await shipCheck.rateLimit(deps(), who(req)); return shoppingList.checkAllItems(deps(), uid(req)); }));
  r.post('/me/shopping-list/request', active((req) => shoppingList.requestListItems(deps(), uid(req), req.body, actor(req))), 201);

  r.post('/me/uploads/verify', active((req) => uploads.verifyOwnUpload(deps(), uid(req), req.body)));
  r.post('/me/uploads/reference-image', active((req) => shopping.presignReferenceImage(deps(), uid(req), req.body)));
  r.post('/me/shopping-requests', active((req) => shopping.createShoppingRequest(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/shopping-requests', async (req) => ({ items: await shopping.listCustomerRequests(deps(), uid(req)) }));
  r.get('/me/shopping-requests/{id}', (req) => shopping.getCustomerRequest(deps(), uid(req), req.params.id!));
  r.post('/me/shopping-requests/{id}/cancel', active((req) => shopping.cancelCustomerRequest(deps(), uid(req), req.params.id!, actor(req))));

  r.get('/me/quotations', async (req) => ({ items: await quotations.listCustomerQuotations(deps(), uid(req)) }));
  r.get('/me/quotations/{id}', (req) => quotations.getCustomerQuotationDetail(deps(), uid(req), req.params.id!));
  r.post('/me/quotations/{id}/approve', active((req) => quotations.approveQuotation(deps(), uid(req), req.params.id!, req.body, actor(req))));
  r.post('/me/quotations/{id}/request-changes', active((req) => quotations.requestQuotationChanges(deps(), uid(req), req.params.id!, req.body, actor(req))));

  r.get('/me/payments', async (req) => ({ items: await payments.listCustomerPayments(deps(), uid(req)) }));
  r.get('/me/payments/{id}/invoice', (req) => invoices.customerInvoice(deps(), uid(req), req.params.id!));
  r.get('/me/payments/{id}/receipt', (req) => receipts.customerReceipt(deps(), uid(req), req.params.id!));
  r.post('/me/payments', active((req) => payments.retryPayment(deps(), uid(req), req.body)), 201);
  r.post('/me/orders/{id}/cancel', active((req) => cancelOwnUnpaidOrder(deps(), uid(req), req.params.id!, actor(req))));
  r.post('/me/orders/{id}/change-offer', active((req) => changeOrderOffer(deps(), uid(req), req.params.id!, actor(req))));
  r.post('/me/payments/{id}/pay-online', active((req) => payments.switchToOnlinePayment(deps(), uid(req), req.params.id!)));
  r.post('/me/payments/{id}/razorpay/confirm', (req) => payments.confirmRazorpayPayment(deps(), uid(req), req.params.id!, req.body));
  r.get('/me/orders', async (req) => ({ items: await deps().repos.orders.listAllByOwner(uid(req)) }));
  r.post('/me/store-orders', active((req) => payments.createStoreOrder(deps(), uid(req), req.body, actor(req))), 201);
  // What the customer will pay with the offer that applies (their code or an automatic offer); nothing is reserved.
  r.post('/me/checkout/preview', active((req) => checkoutPreview(deps(), uid(req), req.body)));

  r.post('/me/shipping-estimate', (req) => shipments.estimateSelection(deps(), uid(req), req.body));
  r.post('/me/consolidations', active((req) => shipments.requestConsolidation(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/shipments', async (req) => ({ items: await shipments.listCustomerShipments(deps(), uid(req)) }));
  r.get('/me/shipments/{id}', (req) => shipments.getCustomerShipment(deps(), uid(req), req.params.id!));

  r.get('/me/gift-orders', async (req) => ({ items: await gifts.listCustomerGifts(deps(), uid(req)) }));
  r.post('/me/gift-orders/custom-request', active((req) => gifts.createCustomGiftRequest(deps(), uid(req), req.body, actor(req))), 201);
  r.post('/me/gift-orders', active((req) => gifts.createGiftOrder(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/gift-orders/{id}', (req) => gifts.getCustomerGift(deps(), uid(req), req.params.id!));
  r.post('/me/gift-orders/{id}/cancel', active((req) => gifts.cancelCustomerGift(deps(), uid(req), req.params.id!, actor(req))));

  r.get('/me/notifications', (req) => deps().repos.notifications.listByOwner(uid(req), { limit: 50, cursor: req.query.cursor }));
  r.post('/me/notifications/{id}/read', (req) => markRead(deps(), uid(req), req.params.id!));
  r.post('/me/notifications/read-all', (req) => markAllRead(deps(), uid(req)));

  r.get('/me/support/tickets', async (req) => ({ items: await support.listCustomerTickets(deps(), uid(req)) }));
  r.post('/me/support/tickets', (req) => support.createTicket(deps(), uid(req), req.body, actor(req)), 201);
  r.get('/me/support/tickets/{id}', (req) => support.getCustomerTicket(deps(), uid(req), req.params.id!));
  r.post('/me/support/tickets/{id}/messages', (req) => support.customerReply(deps(), uid(req), req.params.id!, req.body), 201);

  return r;
}
