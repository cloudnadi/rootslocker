import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { createProduct } from '../services/catalog';
import { createGiftOrder } from '../services/gifts';
import { createStoreOrder, recordPayment } from '../services/payments';
import { createAddress, deleteAddress, listAddresses, updateAddress } from '../services/profile';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const GST = { gstin: '32AAAAA0000A1ZB', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599' }, exportZeroRated: true };
const COMPANY = '12 Example Road, Kochi, Kerala 682001';
const addr = (over: Record<string, unknown> = {}) => ({ type: 'SHIPPING', name: 'Asha Menon', line1: '1-2-3 Roppongi', city: 'Tokyo', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000', ...over });

async function setup(billing: boolean | { region?: string; country?: string } = false) {
  const t = testDeps('2026-11-08T09:00:00.000Z');
  await updateConfig(t.deps, { expectedVersion: 0, exchangeRates: { JPY: 0.5 }, gst: GST, business: { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: COMPANY, supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kochi' } }, ADMIN);
  await customer(t.deps, 'u1', 'JP', 'JPY', billing);
  return t;
}

/** A personal-shopping quotation, approved by the customer: returns the payment to settle. */
async function approved(deps: Awaited<ReturnType<typeof setup>>['deps']) {
  const sr = await createShoppingRequest(deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true }, displayCurrency: 'JPY' }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  const total = (await deps.repos.quotations.getOrThrow(q.id)).totalDisplay;
  return approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: total, expectedCurrency: 'INR' }, actor('u1'));
}

describe('the invoice address is the customer’s billing address', () => {
  it('uses the registered billing address, not a shipping address and never RootsLocker’s own', async () => {
    const { deps } = await setup();
    await createAddress(deps, 'u1', addr({ type: 'SHIPPING', line1: '9 Shipping Lane', isDefault: true }));
    await createAddress(deps, 'u1', addr({ type: 'BILLING', name: 'Asha Menon Billing', line1: '7 Billing Avenue', city: 'Osaka', region: 'Osaka', postalCode: '530-0001' }));
    const { payment } = await approved(deps);
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv.customer).toMatchObject({ name: 'Asha Menon Billing', country: 'JP', address: '7 Billing Avenue, Osaka, Osaka, 530-0001' });
    expect(inv.customer.address).not.toContain('Shipping Lane');
    expect(inv.customer.address).not.toContain('Example Road');
    expect(inv.supplier.address).toBe(COMPANY);
  });

  it('takes the country and state for tax from the billing address', async () => {
    const { deps } = await setup({ country: 'IN', region: 'Maharashtra' });
    // A shipping address abroad does not change where the invoice is billed.
    await createAddress(deps, 'u1', addr({ type: 'SHIPPING' }));
    const { payment } = await approved(deps);
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv.customer).toMatchObject({ country: 'IN', stateCode: '27' });
    expect(inv.series).toBe('D');
  });

  it('never prints RootsLocker’s address as the customer’s when an older account has no billing address', async () => {
    const { deps } = await setup(true);
    const { payment } = await approved(deps);
    // The billing address was removed from an old record before the invoice is issued.
    await deps.repos.addresses.delete('bill-u1');
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv.customer.address).toBeUndefined();
  });
});

describe('a billing address is needed before paying', () => {
  it('blocks quotation approval, Shop orders and local gift orders, and creates no order', async () => {
    const { deps } = await setup(false);
    await createAddress(deps, 'u1', addr()); // a shipping address does not count
    await expect(approved(deps)).rejects.toMatchObject({ statusCode: 400, code: 'BILLING_ADDRESS_REQUIRED' });
    const p = await createProduct(deps, { slug: 'chips', name: 'Chips', priceInr: 10_000, stock: 5, status: 'PUBLISHED', restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: ['JP'] }, ADMIN);
    await expect(createStoreOrder(deps, 'u1', { items: [{ productId: p.id, quantity: 1 }], confirm: true }, actor('u1'))).rejects.toMatchObject({ code: 'BILLING_ADDRESS_REQUIRED' });
    const hamper = await createProduct(deps, { slug: 'h', name: 'Hamper', kind: 'HAMPER', priceInr: 100_000, stock: 5, status: 'PUBLISHED', weightGrams: 1000, restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: [] }, ADMIN);
    const recipient = { name: 'Amma', phone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN' };
    await expect(createGiftOrder(deps, 'u1', { productId: hamper.id, mode: 'LOCAL', recipient, senderName: 'R', confirm: true }, actor('u1'))).rejects.toMatchObject({ code: 'BILLING_ADDRESS_REQUIRED' });
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(0);
  });

  it('lets the customer pay once the billing address is added', async () => {
    const { deps } = await setup(false);
    await expect(approved(deps)).rejects.toMatchObject({ code: 'BILLING_ADDRESS_REQUIRED' });
    await createAddress(deps, 'u1', addr({ type: 'BILLING' }));
    const { payment } = await approved(deps);
    expect(payment).toBeTruthy();
  });
});

describe('a Shop order needs a shipping address too', () => {
  it('asks for the shipping address after the billing address, and orders once both exist', async () => {
    const { deps } = await setup(true); // billing only
    const p = await createProduct(deps, { slug: 'chips2', name: 'Chips', priceInr: 10_000, stock: 5, status: 'PUBLISHED', restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: ['JP'] }, ADMIN);
    const order = () => createStoreOrder(deps, 'u1', { items: [{ productId: p.id, quantity: 1 }], confirm: true }, actor('u1'));
    await expect(order()).rejects.toMatchObject({ statusCode: 400, code: 'SHIPPING_ADDRESS_REQUIRED' });
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(0);
    await createAddress(deps, 'u1', addr({ type: 'SHIPPING' }));
    expect(await order()).toMatchObject({ order: expect.anything() });
  });
});

describe('billing and shipping addresses', () => {
  it('allows one billing address only, which cannot be deleted or turned into a shipping address', async () => {
    const { deps } = await setup(false);
    const billing = await createAddress(deps, 'u1', addr({ type: 'BILLING' }));
    expect(billing.isDefault).toBe(true);
    await expect(createAddress(deps, 'u1', addr({ type: 'BILLING', line1: 'Another' }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(deleteAddress(deps, 'u1', billing.id)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateAddress(deps, 'u1', billing.id, { type: 'SHIPPING' })).rejects.toMatchObject({ statusCode: 400 });
    const ship = await createAddress(deps, 'u1', addr({ type: 'SHIPPING' }));
    await expect(updateAddress(deps, 'u1', ship.id, { type: 'BILLING' })).rejects.toMatchObject({ statusCode: 400 });
    expect(await updateAddress(deps, 'u1', billing.id, { line1: '5 New Street' })).toMatchObject({ line1: '5 New Street', type: 'BILLING' });
  });

  it('keeps several shipping addresses, domestic and international, with one default', async () => {
    const { deps } = await setup(false);
    const jp = await createAddress(deps, 'u1', addr());
    const india = await createAddress(deps, 'u1', addr({ line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN', phone: '+91 98470 00000' }));
    expect([jp.isDefault, india.isDefault]).toEqual([true, false]);
    await updateAddress(deps, 'u1', india.id, { isDefault: true });
    const shipping = (await listAddresses(deps, 'u1')).filter((a) => a.type === 'SHIPPING');
    expect(shipping.filter((a) => a.isDefault).map((a) => a.id)).toEqual([india.id]);
    // Deleting the default hands the default to the next one.
    await deleteAddress(deps, 'u1', india.id);
    expect((await listAddresses(deps, 'u1')).filter((a) => a.type === 'SHIPPING' && a.isDefault).map((a) => a.id)).toEqual([jp.id]);
  });
});
