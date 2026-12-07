import { describe, expect, it } from 'vitest';
import { purchaseEntriesOf, purchaseSuppliersOf, purchaseTotalOf } from '@rootslocker/shared';
import { adminUpdateRequest, createShoppingRequest, getCustomerRequest } from '../services/shopping';
import { recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, getCustomerQuotation, sendQuotation } from '../services/quotations';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const NOTES = '1. Toor Dal – 500 g × 6 packs (3KG) 2. Moong Dal – 500 g × 4 packs (2KG)';

async function setup() {
  const t = testDeps();
  await customer(t.deps, 'u1');
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Grocery & Snacks List', quantity: 1, notes: NOTES }] }, actor('u1'));
  const bump = async (status: string) => {
    const cur = await t.deps.repos.shoppingRequests.getOrThrow(sr.id);
    return adminUpdateRequest(t.deps, sr.id, { expectedVersion: cur.version, status }, ADMIN);
  };
  const edit = async (body: Record<string, unknown>) => {
    const cur = await t.deps.repos.shoppingRequests.getOrThrow(sr.id);
    return adminUpdateRequest(t.deps, sr.id, { expectedVersion: cur.version, ...body }, ADMIN);
  };
  return { ...t, sr, itemId: sr.items[0]!.id, bump, edit };
}

/** Pays the request so it can move to PURCHASE_IN_PROGRESS. */
async function toPurchase(s: Awaited<ReturnType<typeof setup>>) {
  await s.bump('REVIEWING');
  const q = await createQuotation(s.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: s.sr.id, pricing: { productValueInr: 500_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(s.deps, q.id, ADMIN);
  const quote = await getCustomerQuotation(s.deps, 'u1', q.id);
  const { payment } = await approveQuotation(s.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
  await recordPayment(s.deps, payment.id, { status: 'PAID' }, ADMIN);
  await s.bump('PURCHASE_IN_PROGRESS');
}

describe('staff edit a request’s item notes', () => {
  it('replaces the notes, keeps the old text in the audit trail, and the customer sees the new notes', async () => {
    const s = await setup();
    const saved = await s.edit({ itemNotes: [{ itemId: s.itemId, notes: `${NOTES} 3. Channa Dal – 500 g × 4 packs (2KG)` }] });
    expect(saved.items[0]!.notes).toContain('3. Channa Dal');
    expect((await getCustomerRequest(s.deps, 'u1', s.sr.id)).items[0]!.notes).toContain('3. Channa Dal');
    const entry = (await s.deps.repos.audit.forEntity('SHOPPING_REQUEST', s.sr.id)).find((a) => a.action === 'shopping_request.updated')!;
    expect(JSON.stringify(entry.previousValue)).toContain('1. Toor Dal');
    expect(entry.actorId).toBe('admin-1');
  });

  it('clears the notes with an empty text, and rejects an unknown item or too long a text', async () => {
    const s = await setup();
    expect((await s.edit({ itemNotes: [{ itemId: s.itemId, notes: '  ' }] })).items[0]!.notes).toBeUndefined();
    await expect(s.edit({ itemNotes: [{ itemId: 'nope', notes: 'x' }] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(s.edit({ itemNotes: [{ itemId: s.itemId, notes: 'x'.repeat(1001) }] })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is refused on a cancelled request', async () => {
    const s = await setup();
    await s.bump('CANCELLED');
    await expect(s.edit({ itemNotes: [{ itemId: s.itemId, notes: 'late change' }] })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('staff correct a purchase line', () => {
  it('updates supplier, reference and price, and keeps the first purchase date', async () => {
    const s = await setup();
    await toPurchase(s);
    const first = await s.edit({ purchases: [{ itemId: s.itemId, supplier: 'BigBasket', supplierOrderRef: 'BB-1', unitPrice: { amount: 480_000, currency: 'INR' } }] });
    const at = first.items[0]!.purchases![0]!.purchasedAt;
    s.advance(1);
    const fixed = await s.edit({ purchases: [{ itemId: s.itemId, supplier: 'BigBasket', supplierOrderRef: 'BB-1', unitPrice: { amount: 498_500, currency: 'INR' } }] });
    expect(fixed.items[0]!.purchases).toEqual([expect.objectContaining({ supplier: 'BigBasket', amount: { amount: 498_500, currency: 'INR' }, purchasedAt: at })]);
  });

  it('records several suppliers on one line, keeps the first date, and rejects mixed currencies', async () => {
    const s = await setup();
    await toPurchase(s);
    const first = await s.edit({ purchaseEntries: [{ itemId: s.itemId, entries: [
      { supplier: 'BigBasket', supplierOrderRef: 'BB-1', amount: { amount: 300_000, currency: 'INR' } },
      { supplier: 'Local store', amount: { amount: 120_050, currency: 'INR' } },
    ] }] });
    expect(first.items[0]!.purchases).toHaveLength(2);
    expect(purchaseTotalOf(first.items[0]!)).toEqual({ amount: 420_050, currency: 'INR' });
    expect(purchaseSuppliersOf(first.items[0]!)).toBe('BigBasket, Local store');
    const at = first.items[0]!.purchases![0]!.purchasedAt;
    s.advance(1);
    const fixed = await s.edit({ purchaseEntries: [{ itemId: s.itemId, entries: [{ supplier: 'BigBasket', amount: { amount: 310_000, currency: 'INR' } }] }] });
    expect(fixed.items[0]!.purchases).toEqual([expect.objectContaining({ supplier: 'BigBasket', purchasedAt: at })]);
    await expect(s.edit({ purchaseEntries: [{ itemId: s.itemId, entries: [{ supplier: 'A', amount: { amount: 1, currency: 'INR' } }, { supplier: 'B', amount: { amount: 1, currency: 'USD' } }] }] })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('still reads a purchase stored the older way (one unit price)', () => {
    const old = { quantity: 3, purchase: { supplier: 'Old Shop', unitPrice: { amount: 1000, currency: 'INR' as const }, purchasedAt: '2026-01-01T00:00:00Z' } };
    expect(purchaseEntriesOf(old)).toEqual([{ supplier: 'Old Shop', supplierOrderRef: undefined, amount: { amount: 3000, currency: 'INR' }, purchasedAt: '2026-01-01T00:00:00Z' }]);
    expect(purchaseTotalOf({ quantity: 1 })).toBeUndefined();
  });
});
