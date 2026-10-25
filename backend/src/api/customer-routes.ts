import type { CustomerAuth } from '../auth/context';
import { Router, type Request } from '../lib/http';
import { actorFrom, type Deps } from '../services/context';
import { customerDashboard } from '../services/dashboard';
import * as locker from '../services/locker';
import { markAllRead, markRead } from '../services/notifications';
import * as payments from '../services/payments';
import * as profile from '../services/profile';
import * as quotations from '../services/quotations';
import * as shipments from '../services/shipments';
import * as shopping from '../services/shopping';
import * as shipCheck from '../services/ship-check';
import * as support from '../services/support';
import * as gifts from '../services/gifts';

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

  r.post('/auth/profile', (req) => profile.ensureProfile(deps(), { userId: uid(req), email: req.auth.email }, req.body, actor(req)), 201);
  r.get('/me', async (req) => {
    const p = await deps().repos.users.get(uid(req));
    return { profile: p ?? null, needsProfile: !p };
  });
  r.patch('/me', (req) => profile.updateProfile(deps(), uid(req), req.body, actor(req)));
  r.get('/me/dashboard', (req) => customerDashboard(deps(), uid(req)));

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
  r.post('/me/packages', active((req) => locker.registerExpectedPackage(deps(), uid(req), req.body, actor(req))), 201);
  r.post('/me/packages/{id}/cancel', active((req) => locker.cancelExpectedPackage(deps(), uid(req), req.params.id!, actor(req))));

  // "Can I ship this?" for shopping-request items and expected packages (destination = the customer's).
  r.post('/me/ship-check/classify', active(async (req) => shipCheck.classifyProduct(deps(), { ...(req.body as object), destination: await shipCheck.customerDestination(deps(), uid(req)) }, { kind: 'customer', userId: uid(req) }, shipCheck.channelOf(req.query.context))));
  r.post('/me/ship-check/check', active(async (req) => shipCheck.checkHsCode(deps(), { ...(req.body as object), destination: await shipCheck.customerDestination(deps(), uid(req)) }, shipCheck.channelOf(req.query.context))));
  r.get('/me/ship-check/destination', async (req) => ({ destination: await shipCheck.customerDestination(deps(), uid(req), false) ?? null }));

  r.post('/me/uploads/reference-image', active((req) => shopping.presignReferenceImage(deps(), uid(req), req.body)));
  r.post('/me/shopping-requests', active((req) => shopping.createShoppingRequest(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/shopping-requests', async (req) => ({ items: await shopping.listCustomerRequests(deps(), uid(req)) }));
  r.get('/me/shopping-requests/{id}', (req) => shopping.getCustomerRequest(deps(), uid(req), req.params.id!));
  r.post('/me/shopping-requests/{id}/cancel', active((req) => shopping.cancelCustomerRequest(deps(), uid(req), req.params.id!, actor(req))));

  r.get('/me/quotations', async (req) => ({ items: await quotations.listCustomerQuotations(deps(), uid(req)) }));
  r.get('/me/quotations/{id}', (req) => quotations.getCustomerQuotation(deps(), uid(req), req.params.id!));
  r.post('/me/quotations/{id}/approve', active((req) => quotations.approveQuotation(deps(), uid(req), req.params.id!, req.body, actor(req))));
  r.post('/me/quotations/{id}/request-changes', active((req) => quotations.requestQuotationChanges(deps(), uid(req), req.params.id!, req.body, actor(req))));

  r.get('/me/payments', async (req) => ({ items: await payments.listCustomerPayments(deps(), uid(req)) }));
  r.post('/me/payments', active((req) => payments.retryPayment(deps(), uid(req), req.body)), 201);
  r.post('/me/payments/{id}/razorpay/confirm', (req) => payments.confirmRazorpayPayment(deps(), uid(req), req.params.id!, req.body));
  r.get('/me/orders', async (req) => ({ items: await deps().repos.orders.listAllByOwner(uid(req)) }));
  r.post('/me/store-orders', active((req) => payments.createStoreOrder(deps(), uid(req), req.body, actor(req))), 201);

  r.post('/me/shipping-estimate', (req) => shipments.estimateSelection(deps(), uid(req), req.body));
  r.post('/me/consolidations', active((req) => shipments.requestConsolidation(deps(), uid(req), req.body, actor(req))), 201);
  r.get('/me/shipments', async (req) => ({ items: await shipments.listCustomerShipments(deps(), uid(req)) }));
  r.get('/me/shipments/{id}', (req) => shipments.getCustomerShipment(deps(), uid(req), req.params.id!));

  r.get('/me/gift-orders', async (req) => ({ items: await gifts.listCustomerGifts(deps(), uid(req)) }));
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
