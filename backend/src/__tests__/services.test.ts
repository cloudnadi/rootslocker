import { describe, expect, it } from 'vitest';
import { ensureProfile, createAddress } from '../services/profile';
import { getCustomerLocker, receivePackage, adminUpdateItem, registerExpectedPackage, adminRegisterExpectedPackages, getCustomerItem, cancelExpectedPackage } from '../services/locker';
import { createShoppingRequest, adminUpdateRequest, getCustomerRequest } from '../services/shopping';
import { approveQuotation, createQuotation, sendQuotation, getCustomerQuotation } from '../services/quotations';
import { recordPayment, createRefund } from '../services/payments';
import { requestConsolidation, adminUpdateShipment, getCustomerShipment } from '../services/shipments';
import { getPublicConfig, updateConfig } from '../services/config';
import { sendStorageReminders } from '../services/jobs';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

describe('profile & locker', () => {
  it('creates a profile with a unique sequential locker, idempotently', async () => {
    const { deps, email } = testDeps();
    const a = await customer(deps, 'u1');
    const again = await ensureProfile(deps, { userId: 'u1', email: 'u1@example.com' }, {});
    const b = await customer(deps, 'u2');
    expect(a.lockerId).toMatch(/^ROOTS-\d{6}$/);
    expect(again.lockerId).toBe(a.lockerId);
    expect(b.lockerId).not.toBe(a.lockerId);
    expect(email.outbox.map((m) => m.subject)).toContain(`Your India locker ${a.lockerId} is active`);
  });

  it('validates postal codes per country', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    await expect(createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: 'ABC', country: 'JP', phone: '+81 90 0000 0000' })).rejects.toThrow(/postal code/i);
    const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
    expect(addr.isDefault).toBe(true);
  });

  it('strips internal fields from customer item views', async () => {
    const { deps } = testDeps();
    const u = await customer(deps, 'u1');
    const item = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 800, condition: 'GOOD', notes: 'internal only', storageLocation: 'A-1' }, ADMIN);
    const view = await getCustomerItem(deps, 'u1', item.id);
    expect(view).not.toHaveProperty('notes');
    expect(view).not.toHaveProperty('storageLocation');
    expect(view.status).toBe('STORED');
    expect(view.restrictions.warningKeys).toContain('restriction.warning.UNVERIFIED');
  });
});

describe('tenant isolation', () => {
  it('never exposes one customer’s records to another (404, not 403)', async () => {
    const { deps } = testDeps();
    const a = await customer(deps, 'alice');
    await customer(deps, 'bob');
    const item = await receivePackage(deps, { lockerId: a.lockerId, noPhotosReason: 'test fixture', productName: 'Books', weightGrams: 500, condition: 'GOOD' }, ADMIN);
    const sr = await createShoppingRequest(deps, 'alice', { items: [{ productName: 'Sweets', quantity: 1 }] }, actor('alice'));
    await expect(getCustomerItem(deps, 'bob', item.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(getCustomerRequest(deps, 'bob', sr.id)).rejects.toMatchObject({ statusCode: 404 });
    const bobLocker = await getCustomerLocker(deps, 'bob');
    expect(bobLocker.summary.itemCount).toBe(0);
  });

  it('rejects reference image keys outside the customer’s own prefix', async () => {
    const { deps } = testDeps();
    await customer(deps, 'alice');
    await expect(
      createShoppingRequest(deps, 'alice', { items: [{ productName: 'x', quantity: 1, referenceImageKeys: ['customers/bob/references/x.png'] }] }, actor('alice')),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('personal shopping workflow', () => {
  async function setup() {
    const t = testDeps();
    await updateConfig(t.deps, { expectedVersion: 0, exchangeRates: { JPY: 0.5 } }, ADMIN);
    await customer(t.deps, 'u1');
    const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
    await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
    const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850000, applyServiceFee: true } }, ADMIN);
    await sendQuotation(t.deps, q.id, ADMIN);
    return { ...t, sr, q };
  }

  it('hides draft quotations from customers', async () => {
    const t = testDeps();
    await customer(t.deps, 'u1');
    const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'x', quantity: 1 }] }, actor('u1'));
    const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 1000 }, displayCurrency: 'INR' }, ADMIN);
    await expect(getCustomerQuotation(t.deps, 'u1', q.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('locks the exchange rate and requires explicit confirmation to approve', async () => {
    const { deps, q } = await setup();
    const quote = await getCustomerQuotation(deps, 'u1', q.id);
    // Customers are billed in INR, whatever their own currency is.
    expect(quote.displayCurrency).toBe('INR');
    expect(quote.exchangeRate).toBe(1);
    expect(quote.totalDisplay).toBe(quote.totalBase);
    await expect(approveQuotation(deps, 'u1', q.id, { confirm: false }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay + 1, expectedCurrency: 'INR' }, actor('u1')),
    ).rejects.toMatchObject({ code: 'QUOTATION_CHANGED' });
  });

  it('does not allow purchasing before payment is recorded', async () => {
    const { deps, sr, q } = await setup();
    const quote = await getCustomerQuotation(deps, 'u1', q.id);
    const { payment, order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    expect(payment.status).toBe('PENDING');
    expect(order.amount).toEqual({ amount: quote.totalDisplay, currency: 'INR' });
    let current = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    expect(current.status).toBe('APPROVED');
    await expect(adminUpdateRequest(deps, sr.id, { expectedVersion: current.version, status: 'PURCHASE_IN_PROGRESS' }, ADMIN)).rejects.toThrow(/Payment must be recorded/);
    await recordPayment(deps, payment.id, { status: 'PAID', providerReference: 'BANK-1' }, ADMIN);
    current = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    const updated = await adminUpdateRequest(deps, sr.id, { expectedVersion: current.version, status: 'PURCHASE_IN_PROGRESS' }, ADMIN);
    expect(updated.status).toBe('PURCHASE_IN_PROGRESS');
  });

  it('registers purchased items as expected locker items and marks the request received once all arrive', async () => {
    const t = testDeps();
    const u = await customer(t.deps, 'u1');
    const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }, { productName: 'Spices', quantity: 2 }] }, actor('u1'));
    // Skip the quote/payment steps: put the request straight into the purchased state.
    const purchased = await t.deps.repos.shoppingRequests.save({ ...sr, status: 'PURCHASE_IN_PROGRESS', orderId: 'o1' });
    await adminUpdateRequest(t.deps, sr.id, { expectedVersion: purchased.version, status: 'PURCHASED' }, ADMIN);
    const [saree, spices] = (await t.deps.repos.items.listAllByOwner('u1')).sort((a, b) => a.productName.localeCompare(b.productName)).reverse();
    expect(saree).toMatchObject({ status: 'EXPECTED', source: 'PERSONAL_SHOPPER', shoppingRequestId: sr.id, lockerId: u.lockerId });
    expect((await getCustomerRequest(t.deps, 'u1', sr.id)).lockerItems).toHaveLength(2);

    await receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', expectedItemId: saree!.id, productName: 'Saree', weightGrams: 800, condition: 'GOOD' }, ADMIN);
    expect((await t.deps.repos.shoppingRequests.getOrThrow(sr.id)).status).toBe('PURCHASED');
    await receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', expectedItemId: spices!.id, productName: 'Spices', weightGrams: 300, condition: 'GOOD' }, ADMIN);
    expect((await t.deps.repos.shoppingRequests.getOrThrow(sr.id)).status).toBe('RECEIVED');
  });

  it('refunds partially then fully', async () => {
    const { deps, q } = await setup();
    const quote = await getCustomerQuotation(deps, 'u1', q.id);
    const { payment } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const r1 = await createRefund(deps, { paymentId: payment.id, amount: 100, reason: 'Price drop' }, ADMIN);
    expect(r1.payment.status).toBe('PARTIALLY_REFUNDED');
    await expect(createRefund(deps, { paymentId: payment.id, amount: payment.amount.amount, reason: 'x' }, ADMIN)).rejects.toThrow(/exceeds/);
    const r2 = await createRefund(deps, { paymentId: payment.id, amount: payment.amount.amount - 100, reason: 'Cancelled' }, ADMIN);
    expect(r2.payment.status).toBe('REFUNDED');
    const audit = await deps.repos.audit.forEntity('PAYMENT', payment.id);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['payment.paid', 'payment.refunded']));
  });
});

describe('consolidation & shipping', () => {
  it('runs the shipment lifecycle and keeps items in sync', async () => {
    const { deps } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, exchangeRates: { JPY: 0.5 } }, ADMIN);
    const u = await customer(deps, 'u1');
    const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
    const i1 = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
    const i2 = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Books', weightGrams: 1100, condition: 'NOT_INSPECTED' }, ADMIN);

    await expect(requestConsolidation(deps, 'u1', { itemIds: [i1.id, i2.id], addressId: addr.id }, actor('u1'))).rejects.toThrow(/Only items stored/);
    await adminUpdateItem(deps, i2.id, { expectedVersion: i2.version, status: 'STORED', shippingEligibility: 'ALLOWED' }, ADMIN);

    const needsAck = await requestConsolidation(deps, 'u1', { itemIds: [i1.id, i2.id], addressId: addr.id }, actor('u1'));
    expect(needsAck).toHaveProperty('requiresAcknowledgement', true);
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [i1.id, i2.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string; totalWeightGrams: number } };
    expect(shipment.totalWeightGrams).toBe(2000);

    let s = await deps.repos.shipments.getOrThrow(shipment.id);
    s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300000, applyPackagingFee: true }, carrierCode: 'INDIA_POST' }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    const quote = await getCustomerQuotation(deps, 'u1', q.id);
    const { payment } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: quote.displayCurrency }, actor('u1'));
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    s = await deps.repos.shipments.getOrThrow(s.id);
    expect(s.status).toBe('PAID');

    await expect(adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PACKED' }, ADMIN)).rejects.toThrow(/packed weight/);
    s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PACKED', packedWeightGrams: 2300, packedDimensions: { lengthCm: 40, widthCm: 30, heightCm: 20 } }, ADMIN);
    expect((await deps.repos.items.getOrThrow(i1.id)).status).toBe('PACKED');
    await expect(adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'LABEL_CREATED' }, ADMIN)).rejects.toThrow(/tracking number/);
    s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'LABEL_CREATED', trackingNumber: 'DHL123' }, ADMIN);
    for (const status of ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const) {
      s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status }, ADMIN);
    }
    expect((await deps.repos.items.getOrThrow(i2.id)).status).toBe('SHIPPED');
    const detail = await getCustomerShipment(deps, 'u1', s.id);
    expect(detail.timeline.every((m) => m.reachedAt)).toBe(true);
    expect(detail.trackingUrl).toContain('indiapost.gov.in'); // India Post's page cannot be pre-filled with the number
    await expect(adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PACKED' }, ADMIN)).rejects.toMatchObject({ name: 'InvalidTransitionError' });
  });

  it('blocks items restricted for the destination country', async () => {
    const { deps } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, countryRestrictions: { AU: ['PERISHABLE'] } }, ADMIN);
    const u = await customer(deps, 'u1', 'AU', 'AUD');
    const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Sydney', postalCode: '2000', country: 'AU', phone: '+61 400 000 000' });
    const i = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Sweets', weightGrams: 500, condition: 'GOOD' }, ADMIN);
    await adminUpdateItem(deps, i.id, { expectedVersion: i.version, restrictionFlags: ['FOOD', 'PERISHABLE'], shippingEligibility: 'ALLOWED' }, ADMIN);
    await expect(requestConsolidation(deps, 'u1', { itemIds: [i.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))).rejects.toThrow(/cannot be shipped/);
  });
});

describe('expected packages & reminders', () => {
  it('matches an expected package on receipt and sends one storage reminder', async () => {
    const { deps, advance, email } = testDeps();
    const u = await customer(deps, 'u1');
    const expected = await registerExpectedPackage(deps, 'u1', { seller: 'Amazon India', productDescription: 'Kurta', packageCount: 1 }, actor('u1'));
    const received = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', expectedItemId: expected.id, productName: 'Kurta', weightGrams: 400, condition: 'GOOD' }, ADMIN);
    expect(received.id).toBe(expected.id);
    expect(received.status).toBe('STORED');
    advance(40);
    expect((await sendStorageReminders(deps)).sent).toBe(1);
    expect((await sendStorageReminders(deps)).sent).toBe(0);
    expect(email.outbox.some((m) => m.subject === 'Free storage ends soon')).toBe(true);
  });
});

describe('staff registering expected packages', () => {
  it('registers for a customer with a pickup reference, notifies, and matches on receipt', async () => {
    const { deps, email } = testDeps();
    const u = await customer(deps, 'u1');
    const { items } = await adminRegisterExpectedPackages(deps, { customerId: 'u1', pickupRef: 'PKP-1042', packages: [{ seller: 'Local shop', productDescription: 'Kurta', packageCount: 1 }] }, ADMIN);
    expect(items[0]).toMatchObject({ userId: 'u1', source: 'STAFF_REGISTERED', status: 'EXPECTED', pickupRef: 'PKP-1042', registeredBy: ADMIN.id });
    expect(email.outbox.filter((m) => m.subject === 'We have arranged a pickup for you')).toHaveLength(1);
    expect(email.outbox.some((m) => m.subject === 'We are expecting your package')).toBe(false);
    const view = await getCustomerItem(deps, 'u1', items[0]!.id);
    expect(view.pickupRef).toBe('PKP-1042');
    expect(view).not.toHaveProperty('registeredBy');
    const received = await receivePackage(deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', expectedItemId: items[0]!.id, productName: 'Kurta', weightGrams: 400, condition: 'GOOD' }, ADMIN);
    expect(received.id).toBe(items[0]!.id);
    expect(received.pickupRef).toBe('PKP-1042');
    expect(received.status).toBe('STORED');
  });

  it('requires a pickup reference and an existing customer, and can skip the notification', async () => {
    const { deps, email } = testDeps();
    await customer(deps, 'u1');
    const pkg = [{ seller: 'Shop', productDescription: 'Shoes', packageCount: 1 }];
    await expect(adminRegisterExpectedPackages(deps, { customerId: 'u1', packages: pkg }, ADMIN)).rejects.toThrow();
    await expect(adminRegisterExpectedPackages(deps, { customerId: 'nobody', pickupRef: 'X1', packages: pkg }, ADMIN)).rejects.toThrow(/existing customer/);
    await adminRegisterExpectedPackages(deps, { customerId: 'u1', pickupRef: 'X1', notifyCustomer: false, packages: pkg }, ADMIN);
    expect(email.outbox.some((m) => m.subject === 'We are expecting your package' || m.subject === 'We have arranged a pickup for you')).toBe(false);
  });

  it('sends one pickup message for several packages, naming the pickup reference', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const pkg = (name: string) => ({ seller: 'Shop', productDescription: name, packageCount: 1 });
    await adminRegisterExpectedPackages(deps, { customerId: 'u1', pickupRef: 'PKP-7', packages: [pkg('Shoes'), pkg('Saree')] }, ADMIN);
    const sent = (await deps.repos.notifications.listAllByOwner('u1')).filter((x) => x.event === 'PICKUP_ARRANGED');
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain('PKP-7');
    expect(JSON.stringify(sent[0])).toContain('2 packages');
  });

  it('keeps the courier\'s pickup charge for staff, never shows it to the customer', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const { items } = await adminRegisterExpectedPackages(deps, { customerId: 'u1', pickupRef: 'PKP-5', pickupCarrierInr: 15_000, packages: [{ seller: 'Shop', productDescription: 'Shoes', packageCount: 1 }, { seller: 'Shop', productDescription: 'Saree', packageCount: 1 }] }, ADMIN);
    expect(items.map((i) => i.pickupCarrierInr)).toEqual([15_000, 15_000]);
    const view = await getCustomerItem(deps, 'u1', items[0]!.id);
    expect(view.pickupRef).toBe('PKP-5');
    expect(view).not.toHaveProperty('pickupCarrierInr');
    await expect(adminRegisterExpectedPackages(deps, { customerId: 'u1', pickupRef: 'PKP-6', pickupCarrierInr: -1, packages: [{ seller: 'Shop', productDescription: 'Shoes', packageCount: 1 }] }, ADMIN)).rejects.toThrow();
  });

  it('does not let the customer cancel a pickup our team arranged', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const { items } = await adminRegisterExpectedPackages(deps, { customerId: 'u1', pickupRef: 'PKP-9', packages: [{ seller: 'Shop', productDescription: 'Shoes', packageCount: 1 }] }, ADMIN);
    await expect(cancelExpectedPackage(deps, 'u1', items[0]!.id, actor('u1'))).rejects.toThrow(/contact us/);
    const own = await registerExpectedPackage(deps, 'u1', { seller: 'Amazon India', productDescription: 'Kurta', packageCount: 1 }, actor('u1'));
    expect((await cancelExpectedPackage(deps, 'u1', own.id, actor('u1'))).status).toBe('ARCHIVED');
  });
});

describe('configuration', () => {
  it('versions and audits configuration changes', async () => {
    const { deps } = testDeps();
    const c1 = await updateConfig(deps, { expectedVersion: 0, personalShoppingFeePct: 12 }, ADMIN);
    expect(c1.version).toBe(1);
    await expect(updateConfig(deps, { expectedVersion: 0, personalShoppingFeePct: 15 }, ADMIN)).rejects.toThrow(/changed by someone else/);
    const audit = await deps.repos.audit.forEntity('CONFIG', 'CURRENT');
    expect(audit[0]?.previousValue).toMatchObject({ personalShoppingFeePct: 7 });
    expect(audit[0]?.newValue).toMatchObject({ personalShoppingFeePct: 12 });
  });
});

describe('carrier rate card validation', () => {
  const dhl = (rateCard: unknown[]) => [{ code: 'DHL', name: 'DHL Express', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], rateCard }];
  const days = { min: 3, max: 5 };

  it('accepts weight-step and straight-line zones', async () => {
    const { deps } = testDeps();
    const saved = await updateConfig(deps, {
      expectedVersion: 0,
      carriers: dhl([
        { zone: 'Japan', countries: ['jp'], steps: [{ upToKg: 0.5, amountInr: 300000 }, { upToKg: 1, amountInr: 380000 }], estimatedDays: days },
        { zone: 'Gulf', countries: ['AE'], baseInr: 100000, perKgInr: 40000, estimatedDays: days },
      ]),
    }, ADMIN);
    expect(saved.carriers[0]!.rateCard[0]!.countries).toEqual(['JP']);
  });

  it.each([
    ['steps out of order', [{ zone: 'J', countries: ['JP'], steps: [{ upToKg: 1, amountInr: 1 }, { upToKg: 0.5, amountInr: 2 }], estimatedDays: days }]],
    ['a ₹0 step', [{ zone: 'J', countries: ['JP'], steps: [{ upToKg: 1, amountInr: 0 }], estimatedDays: days }]],
    ['a ₹0 straight-line zone', [{ zone: 'J', countries: ['JP'], baseInr: 0, perKgInr: 0, estimatedDays: days }]],
    ['no prices at all', [{ zone: 'J', countries: ['JP'], estimatedDays: days }]],
    ['a step with both a price and a per-kg rate', [{ zone: 'J', countries: ['JP'], steps: [{ upToKg: 1, amountInr: 1, ratePerKgInr: 1 }], estimatedDays: days }]],
    ['a minimum weight above the step', [{ zone: 'J', countries: ['JP'], steps: [{ fromKg: 5, upToKg: 1, amountInr: 1 }], estimatedDays: days }]],
    ['transit max below min', [{ zone: 'J', countries: ['JP'], baseInr: 1, perKgInr: 1, estimatedDays: { min: 5, max: 3 } }]],
  ])('rejects %s', async (_label, rateCard) => {
    const { deps } = testDeps();
    await expect(updateConfig(deps, { expectedVersion: 0, carriers: dhl(rateCard) }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('stores vendor service details but keeps the vendor name off the public config', async () => {
    const { deps } = testDeps();
    await updateConfig(deps, {
      expectedVersion: 0,
      carriers: [{
        code: 'USA_ECONOMY_DP', name: 'USA Economy (duty paid)', serviceType: 'ECONOMY', vendor: 'Secret Vendor', dutiesIncluded: true,
        validUntil: '2026-10-31', extraCharges: ['₹750 per item'], enabled: true, volumetricDivisor: 5000, weightStepKg: 1,
        serviceLevels: [{ code: 'DDP', name: 'Duty paid' }],
        rateCard: [{ zone: 'USA', countries: ['US'], steps: [{ fromKg: 6, upToKg: 20, ratePerKgInr: 125000 }], estimatedDays: days }],
      }],
    }, ADMIN);
    const pub = await getPublicConfig(deps);
    expect(pub.carriers[0]).toMatchObject({ serviceType: 'ECONOMY', dutiesIncluded: true, validUntil: '2026-10-31', extraCharges: ['₹750 per item'] });
    expect(JSON.stringify(pub)).not.toContain('Secret Vendor');
  });

  it('drops an old per-carrier forwarding fee: every carrier uses the platform-wide fee', async () => {
    const { deps } = testDeps();
    const carriers = dhl([{ zone: 'J', countries: ['JP'], baseInr: 1, perKgInr: 1, estimatedDays: days }]).map((c) => ({ ...c, forwardingFeeInr: 29900 }));
    await updateConfig(deps, { expectedVersion: 0, carriers }, ADMIN);
    const saved = (await deps.repos.config.get()).carriers[0]!;
    expect(saved).not.toHaveProperty('forwardingFeeInr');
    expect((await getPublicConfig(deps)).carriers[0]).not.toHaveProperty('forwardingFeeInr');
  });

  it('rejects a malformed valid-until date', async () => {
    const { deps } = testDeps();
    const carriers = dhl([{ zone: 'J', countries: ['JP'], baseInr: 1, perKgInr: 1, estimatedDays: days }]).map((c) => ({ ...c, validUntil: '31/10/2026' }));
    await expect(updateConfig(deps, { expectedVersion: 0, carriers }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });
});
