import { describe, expect, it } from 'vitest';
import { run, type FixIo } from '../scripts/fix-records';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { recordPayment } from '../services/payments';
import { createAddress } from '../services/profile';
import { approveQuotation, createQuotation, getCustomerQuotation, sendQuotation } from '../services/quotations';
import { requestConsolidation } from '../services/shipments';
import { adminUpdateRequest, createShoppingRequest, recordActualPrice } from '../services/shopping';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const BY = ['--by', 'ops@rootslocker.com'];

function io(answer = '') {
  const lines: string[] = [];
  const asked: string[] = [];
  const out: FixIo = { out: (l = '') => { lines.push(l); }, ask: async (q) => { asked.push(q); return answer; }, env: { STAGE: 'test' } };
  return { out, lines, asked, text: () => lines.join('\n') };
}

/** A paid Personal Shopper request, purchased, with the parcel received and put in a shipment being prepared. */
async function setup() {
  const t = testDeps();
  const u = await customer(t.deps, 'u1');
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 1_000_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(t.deps, q.id, ADMIN);
  const quote = await getCustomerQuotation(t.deps, 'u1', q.id);
  const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
  await recordPayment(t.deps, payment.id, { status: 'PAID' }, ADMIN);
  let cur = await t.deps.repos.shoppingRequests.getOrThrow(sr.id);
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: cur.version, status: 'PURCHASE_IN_PROGRESS' }, ADMIN);
  cur = await t.deps.repos.shoppingRequests.getOrThrow(sr.id);
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: cur.version, status: 'PURCHASED' }, ADMIN);
  const [expected] = await t.deps.repos.items.listAllByOwner('u1');
  const item = await receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', expectedItemId: expected!.id, productName: 'Saree', weightGrams: 8000, condition: 'GOOD' }, ADMIN); // typed 8000 g instead of 800 g
  await adminUpdateItem(t.deps, item.id, { expectedVersion: item.version, status: 'STORED', shippingEligibility: 'ALLOWED' }, ADMIN);
  const addr = await createAddress(t.deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const { shipment } = (await requestConsolidation(t.deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
  const s = await t.deps.repos.shipments.getOrThrow(shipment.id);
  return { ...t, sr, itemId: item.id, shipmentNumber: s.shipmentNumber, shipmentId: s.id };
}

const actions = async (deps: Awaited<ReturnType<typeof setup>>['deps']) => (await deps.repos.audit.recent({ limit: 100 })).items;

describe('records:fix — item weight', () => {
  it('shows the item, then a dry run changes nothing', async () => {
    const { deps, itemId } = await setup();
    const show = io();
    await run(deps, [...BY, '--item', itemId], show.out);
    expect(show.text()).toContain('weight 8000 g (8.00 kg)');
    const dry = io();
    await run(deps, [...BY, '--item', itemId, '--weight-grams', '800', '--reason', 'typo'], dry.out);
    expect(dry.text()).toContain('DRY RUN');
    expect((await deps.repos.items.getOrThrow(itemId)).weightGrams).toBe(8000);
  });

  it('corrects the weight with --apply, asks for confirmation, and writes the audit entry', async () => {
    const { deps, itemId } = await setup();
    const no = io('wrong');
    await run(deps, [...BY, '--item', itemId, '--weight-grams', '800', '--reason', 'typo', '--apply'], no.out);
    expect(no.text()).toContain('Not confirmed');
    expect((await deps.repos.items.getOrThrow(itemId)).weightGrams).toBe(8000);

    const yes = io(itemId);
    await run(deps, [...BY, '--item', itemId, '--weight-grams', '800', '--reason', 'typo', '--apply'], yes.out);
    expect((await deps.repos.items.getOrThrow(itemId)).weightGrams).toBe(800);
    expect(yes.text()).toContain('shipment');
    const entry = (await actions(deps)).find((a) => a.action === 'locker_item.updated' && a.actorId === 'script:records-fix:ops@rootslocker.com');
    expect(entry).toBeTruthy();
  });

  it('needs --by, --reason and a sensible weight', async () => {
    const { deps, itemId } = await setup();
    await expect(run(deps, ['--item', itemId, '--weight-grams', '800'], io().out)).rejects.toThrow('--by');
    await expect(run(deps, [...BY, '--item', itemId, '--weight-grams', '800'], io().out)).rejects.toThrow('--reason');
    await expect(run(deps, [...BY, '--item', itemId, '--weight-grams', '-5', '--reason', 'x'], io().out)).rejects.toThrow('positive');
    await expect(run(deps, [...BY, '--item', itemId, '--weight-grams', '900000', '--reason', 'x'], io().out)).rejects.toThrow('100 kg');
    await expect(run(deps, [...BY, '--item', 'nope', '--weight-grams', '800', '--reason', 'x'], io().out)).rejects.toThrow('No locker item');
    await expect(run(deps, [...BY, '--item', itemId, '--request', 'SR-1'], io().out)).rejects.toThrow('Choose one');
  });
});

describe('records:fix — locker', () => {
  it('lists a locker’s items with their ids, from --locker or a locker id passed to --item', async () => {
    const { deps, itemId } = await setup();
    const lockerId = (await deps.repos.users.getOrThrow('u1')).lockerId!;
    for (const args of [['--locker', lockerId], ['--item', lockerId]]) {
      const o = io();
      await run(deps, [...BY, ...args], o.out);
      expect(o.text()).toContain(itemId);
      expect(o.text()).toContain('8000 g');
    }
    await expect(run(deps, [...BY, '--locker', 'ROOTS-999999'], io().out)).rejects.toThrow('TABLE_NAME');
  });
});

describe('records:fix — shipment weight', () => {
  it('corrects the packed and total weight before the customer is asked to pay', async () => {
    const { deps, shipmentNumber, shipmentId } = await setup();
    await run(deps, [...BY, '--shipment', shipmentNumber, '--total-weight-grams', '800', '--packed-weight-grams', '1200', '--reason', 'typo', '--apply', '--yes'], io().out);
    expect(await deps.repos.shipments.getOrThrow(shipmentId)).toMatchObject({ totalWeightGrams: 800, packedWeightGrams: 1200 });
    expect((await actions(deps)).some((a) => a.action === 'shipment.weight_corrected')).toBe(true);
  });

  it('refuses once the customer has been asked to pay', async () => {
    const { deps, shipmentNumber, shipmentId } = await setup();
    const s = await deps.repos.shipments.getOrThrow(shipmentId);
    await deps.repos.shipments.save({ ...s, status: 'PAYMENT_PENDING' });
    await expect(run(deps, [...BY, '--shipment', shipmentNumber, '--packed-weight-grams', '1200', '--reason', 'typo', '--apply', '--yes'], io().out)).rejects.toThrow('PAYMENT_PENDING');
    expect((await deps.repos.shipments.getOrThrow(shipmentId)).packedWeightGrams).toBe(s.packedWeightGrams);
  });
});

describe('records:fix — a line’s notes and purchase', () => {
  it('lists the lines, then corrects the notes and the purchase, keeping the audit trail', async () => {
    const { deps, sr } = await setup();
    const request = (await deps.repos.shoppingRequests.getOrThrow(sr.id)).requestNumber;
    const show = io();
    await run(deps, [...BY, '--request', request], show.out);
    expect(show.text()).toContain('line 1: Saree');

    await run(deps, [...BY, '--request', request, '--line', '1', '--notes', 'Corrected list: 1. Toor Dal 6 packs', '--reason', 'customer WhatsApp', '--apply', '--yes'], io().out);
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!.notes).toBe('Corrected list: 1. Toor Dal 6 packs');

    await run(deps, [...BY, '--request', request, '--line', '1', '--supplier', 'BigBasket', '--supplier-ref', 'BB-1', '--unit-price-inr', '4985', '--reason', 'typo', '--apply', '--yes'], io().out);
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!.purchases).toEqual([expect.objectContaining({ supplier: 'BigBasket', supplierOrderRef: 'BB-1', amount: { amount: 498_500, currency: 'INR' } })]);
    // Correcting only the price keeps the supplier and reference.
    await run(deps, [...BY, '--request', request, '--line', '1', '--unit-price-inr', '4890', '--reason', 'typo', '--apply', '--yes'], io().out);
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!.purchases).toEqual([expect.objectContaining({ supplier: 'BigBasket', supplierOrderRef: 'BB-1', amount: { amount: 489_000, currency: 'INR' } })]);
    expect((await actions(deps)).filter((a) => a.action === 'shopping_request.line_corrected')).toHaveLength(3);
  });

  it('records several suppliers on one line with --purchase, and refuses the single-supplier flags afterwards', async () => {
    const { deps, sr } = await setup();
    const o = io();
    await run(deps, [...BY, '--request', sr.id, '--line', '1', '--purchase', 'BigBasket|BB-1|3000', '--purchase', 'Local store||1200.50', '--reason', 'two shops', '--apply', '--yes'], o.out);
    expect(o.text()).toContain('DONE');
    const item = (await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!;
    expect(item.purchases!.map((p) => [p.supplier, p.supplierOrderRef, p.amount.amount])).toEqual([['BigBasket', 'BB-1', 300_000], ['Local store', undefined, 120_050]]);
    const show = io();
    await run(deps, [...BY, '--request', sr.id], show.out);
    expect(show.text()).toContain('BigBasket (BB-1) ₹3,000.00 + Local store ₹1,200.50');
    await expect(run(deps, [...BY, '--request', sr.id, '--line', '1', '--unit-price-inr', '10', '--reason', 'x'], io().out)).rejects.toThrow('2 suppliers');
    await expect(run(deps, [...BY, '--request', sr.id, '--line', '1', '--purchase', 'oops', '--reason', 'x'], io().out)).rejects.toThrow('Supplier|reference');
  });

  it('can correct the notes of a completed request, which the admin screen refuses', async () => {
    const { deps, sr } = await setup();
    const r = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    await deps.repos.shoppingRequests.save({ ...r, status: 'COMPLETED' });
    await run(deps, [...BY, '--request', sr.id, '--line', '1', '--notes', 'fixed', '--reason', 'typo', '--apply', '--yes'], io().out);
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!.notes).toBe('fixed');
  });

  it('is a dry run without --apply, and checks the line, reason and purchase fields', async () => {
    const { deps, sr } = await setup();
    const before = (await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!.notes;
    const dry = io();
    await run(deps, [...BY, '--request', sr.id, '--line', '1', '--notes', 'new', '--reason', 'x'], dry.out);
    expect(dry.text()).toContain('DRY RUN');
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).items[0]!.notes).toBe(before);
    await expect(run(deps, [...BY, '--request', sr.id, '--line', '5', '--notes', 'x', '--reason', 'x'], io().out)).rejects.toThrow('no line 5');
    await expect(run(deps, [...BY, '--request', sr.id, '--notes', 'x', '--reason', 'x'], io().out)).rejects.toThrow('--line');
    await expect(run(deps, [...BY, '--request', sr.id, '--line', '1', '--notes', 'x'], io().out)).rejects.toThrow('--reason');
    await expect(run(deps, [...BY, '--request', sr.id, '--line', '1', '--supplier', 'BigBasket', '--reason', 'x'], io().out)).rejects.toThrow('--unit-price-inr');
  });
});

describe('records:fix — shop bill', () => {
  it('replaces a wrongly recorded bill, by request number, and recomputes the difference', async () => {
    const { deps, sr } = await setup();
    await recordActualPrice(deps, sr.id, { actualProductInr: 1_500_000 - 1, customerApprovedOverage: true }, ADMIN); // 14,999.99 typed instead of 10,499.99
    const request = (await deps.repos.shoppingRequests.getOrThrow(sr.id)).requestNumber;
    const o = io();
    await run(deps, [...BY, '--request', request, '--bill-inr', '10499.99', '--reason', 'typo', '--apply', '--yes'], o.out);
    const a = (await deps.repos.shoppingRequests.getOrThrow(sr.id)).priceAdjustment!;
    expect(a).toMatchObject({ actualProductInr: 1_049_999, quotedProductInr: 1_000_000, differenceInr: 49_999 });
    expect(o.text()).toContain('DONE');
    expect((await actions(deps)).some((x) => x.action === 'shopping_request.actual_price.corrected')).toBe(true);
  });

  it('keeps the allowed-difference rule unless --customer-approved is given', async () => {
    const { deps, sr } = await setup();
    await expect(run(deps, [...BY, '--request', sr.id, '--bill-inr', '20000', '--reason', 'x', '--apply', '--yes'], io().out)).rejects.toThrow('approval');
    await run(deps, [...BY, '--request', sr.id, '--bill-inr', '20000', '--customer-approved', '--reason', 'x', '--apply', '--yes'], io().out);
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).priceAdjustment?.actualProductInr).toBe(2_000_000);
  });

  it('refuses once the difference is on an approved shipping quotation', async () => {
    const { deps, sr } = await setup();
    await recordActualPrice(deps, sr.id, { actualProductInr: 1_020_000 }, ADMIN);
    const r = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    await deps.repos.shoppingRequests.save({ ...r, priceAdjustment: { ...r.priceAdjustment!, appliedQuotationId: 'q-1' } });
    await expect(run(deps, [...BY, '--request', sr.id, '--bill-inr', '10000', '--reason', 'x', '--apply', '--yes'], io().out)).rejects.toThrow('manual credit adjustment');
    expect((await deps.repos.shoppingRequests.getOrThrow(sr.id)).priceAdjustment?.actualProductInr).toBe(1_020_000);
  });
});
