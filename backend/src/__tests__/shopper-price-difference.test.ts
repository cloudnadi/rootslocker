import { describe, expect, it } from 'vitest';
import type { DownloadOptions, FileStorage, PresignedUpload, StoredObjectInfo } from '../integrations/storage';
import { createAddress } from '../services/profile';
import { recordPayment } from '../services/payments';
import { adminUpdateItem, getItemInvoiceUrl, receivePackage } from '../services/locker';
import { approveQuotation, createQuotation, getCustomerQuotation, previewQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateShipment, requestConsolidation } from '../services/shipments';
import {
  adminGetRequest,
  adminUpdateRequest,
  confirmPurchaseDocument,
  createShoppingRequest,
  getCustomerRequest,
  presignPurchaseDocument,
  recordActualPrice,
  removePurchaseDocument,
} from '../services/shopping';
import { SAMPLES } from './file-signature.test';
import { ADMIN, customer, testDeps } from './helpers';

class MemoryBucket implements FileStorage {
  objects = new Map<string, { bytes: Uint8Array; contentType: string; size: number }>();
  async presignUpload(key: string, contentType: string): Promise<PresignedUpload> {
    return { key, url: `https://s3.test/${key}`, method: 'PUT', headers: { 'content-type': contentType }, expiresInSeconds: 300 };
  }
  async presignDownload(key: string, _e?: number, _o?: DownloadOptions) {
    return `https://s3.test/${key}?download`;
  }
  async inspect(key: string): Promise<StoredObjectInfo | undefined> {
    const o = this.objects.get(key);
    return o && { size: o.size, contentType: o.contentType, head: o.bytes.slice(0, 12) };
  }
  async remove(key: string) {
    this.objects.delete(key);
  }
}

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

/** A paid Personal Shopper request (quoted product price ₹10,000), with the purchase under way. */
async function paidRequest() {
  const bucket = new MemoryBucket();
  const t = testDeps(undefined, { storage: bucket });
  const u = await customer(t.deps, 'u1');
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 1_000_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(t.deps, q.id, ADMIN);
  const quote = await getCustomerQuotation(t.deps, 'u1', q.id);
  const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
  await recordPayment(t.deps, payment.id, { status: 'PAID', providerReference: 'BANK-1' }, ADMIN);
  const current = await t.deps.repos.shoppingRequests.getOrThrow(sr.id);
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: current.version, status: 'PURCHASE_IN_PROGRESS' }, ADMIN);
  const upload = async (kind: 'INVOICE' | 'PHOTO', bytes: Uint8Array, type: string) => {
    const up = await presignPurchaseDocument(t.deps, sr.id, { kind, contentType: type, contentLength: bytes.length });
    bucket.objects.set(up.key, { bytes, contentType: type, size: bytes.length });
    return confirmPurchaseDocument(t.deps, sr.id, { documentId: up.documentId, kind, key: up.key }, ADMIN);
  };
  return { ...t, bucket, u, sr, q: quote, upload };
}

describe('Personal Shopper: quotation wording', () => {
  it('the product line says the shop prices include GST, as expected', async () => {
    const { q } = await paidRequest();
    expect(q.lines.find((l) => l.code === 'PRODUCT')!.label).toBe('Product price (incl. GST, as expected)');
  });
});

describe('Personal Shopper: shop invoices and photos', () => {
  it('the team adds the shop invoice and photos; the customer sees them on the request; the invoice goes with the locker items', async () => {
    const { deps, sr, upload } = await paidRequest();
    await upload('INVOICE', SAMPLES.pdf, 'application/pdf');
    await upload('PHOTO', SAMPLES.jpeg, 'image/jpeg');
    const mine = await getCustomerRequest(deps, 'u1', sr.id);
    expect(mine.purchaseDocuments.map((d) => [d.kind, d.contentType])).toEqual([['INVOICE', 'application/pdf'], ['PHOTO', 'image/jpeg']]);
    expect(mine.purchaseDocuments[0]!.url).toContain('?download');
    expect(JSON.stringify(mine)).not.toContain('s3Key');
    // Purchased: the expected locker item carries the shop invoice (customs declaration).
    const current = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    await adminUpdateRequest(deps, sr.id, { expectedVersion: current.version, status: 'PURCHASED' }, ADMIN);
    const [item] = await deps.repos.items.listAllByOwner('u1');
    expect(item!.invoiceKey).toMatch(new RegExp(`^shopping/${sr.id}/purchase/invoice-`));
  });

  it('a file that is not what it claims is rejected and never shown', async () => {
    const { deps, sr, upload, bucket } = await paidRequest();
    await expect(upload('PHOTO', SAMPLES.exe, 'image/jpeg')).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
    expect(bucket.objects.size).toBe(0);
    expect((await getCustomerRequest(deps, 'u1', sr.id)).purchaseDocuments).toEqual([]);
  });

  it('cannot be added before the purchase has started, and can be removed', async () => {
    const { deps, sr, upload } = await paidRequest();
    const saved = await upload('PHOTO', SAMPLES.png, 'image/png');
    await removePurchaseDocument(deps, sr.id, saved.purchaseDocuments![0]!.id, ADMIN);
    expect((await adminGetRequest(deps, sr.id)).purchaseDocuments).toEqual([]);
    const other = await createShoppingRequest(deps, 'u1', { items: [{ productName: 'x', quantity: 1 }] }, actor('u1'));
    await expect(presignPurchaseDocument(deps, other.id, { kind: 'PHOTO', contentType: 'image/png', contentLength: 10 })).rejects.toThrow(/once the purchase has started/);
  });
});

describe('Personal Shopper: the price difference goes on the final bill', () => {
  async function shipped(actualInr: number, approved = false) {
    const t = await paidRequest();
    await recordActualPrice(t.deps, t.sr.id, { actualProductInr: actualInr, customerApprovedOverage: approved || undefined }, ADMIN);
    const current = await t.deps.repos.shoppingRequests.getOrThrow(t.sr.id);
    await adminUpdateRequest(t.deps, t.sr.id, { expectedVersion: current.version, status: 'PURCHASED' }, ADMIN);
    const [expected] = await t.deps.repos.items.listAllByOwner('u1');
    const item = await receivePackage(t.deps, { lockerId: t.u.lockerId, noPhotosReason: 'test fixture', expectedItemId: expected!.id, productName: 'Saree', weightGrams: 800, condition: 'GOOD' }, ADMIN);
    await adminUpdateItem(t.deps, item.id, { expectedVersion: item.version, status: 'STORED', shippingEligibility: 'ALLOWED' }, ADMIN);
    const addr = await createAddress(t.deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
    const { shipment } = (await requestConsolidation(t.deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    const s = await t.deps.repos.shipments.getOrThrow(shipment.id);
    await adminUpdateShipment(t.deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
    return { ...t, shipmentId: shipment.id, itemId: item.id };
  }

  it('within +5%: the extra is added to the shipping quotation as its own line, and marked billed once approved', async () => {
    const { deps, sr, shipmentId } = await shipped(1_030_000); // +3%
    expect((await getCustomerRequest(deps, 'u1', sr.id)).priceAdjustment).toEqual({ quotedProductInr: 1_000_000, actualProductInr: 1_030_000, differenceInr: 30_000, applied: false });
    const pricing = { internationalShippingInr: 300_000, applyPackagingFee: true };
    expect((await previewQuotation(deps, { ...pricing, subjectType: 'SHIPMENT', subjectId: shipmentId })).lines.find((l) => l.code === 'PRICE_ADJUSTMENT')!.amount).toBe(30_000);
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: shipmentId, pricing }, ADMIN);
    const line = q.lines.find((l) => l.code === 'PRICE_ADJUSTMENT')!;
    expect(line.amount).toBe(30_000);
    expect(line.label).toContain(sr.requestNumber);
    expect(q.totalBase).toBe(300_000 + 49_900 + 30_000);
    await sendQuotation(deps, q.id, ADMIN);
    const quote = await getCustomerQuotation(deps, 'u1', q.id);
    await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: quote.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    expect((await getCustomerRequest(deps, 'u1', sr.id)).priceAdjustment!.applied).toBe(true);
    // Billed once: a later quotation for the same shipment does not add it again, and the bill can no longer be changed.
    expect((await previewQuotation(deps, { ...pricing, subjectType: 'SHIPMENT', subjectId: shipmentId })).lines.some((l) => l.code === 'PRICE_ADJUSTMENT')).toBe(false);
    await expect(recordActualPrice(deps, sr.id, { actualProductInr: 1_000_000 }, ADMIN)).rejects.toThrow(/already on an approved shipping quotation/);
  });

  it('a lower shop bill is deducted', async () => {
    const { deps, shipmentId } = await shipped(960_000); // −4%
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: shipmentId, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    expect(q.lines.find((l) => l.code === 'PRICE_ADJUSTMENT')!.amount).toBe(-40_000);
    expect(q.totalBase).toBe(300_000 - 40_000);
  });

  it('more than 5% above the quote needs the customer\'s approval first', async () => {
    const { deps, sr } = await paidRequest();
    await expect(recordActualPrice(deps, sr.id, { actualProductInr: 1_060_000 }, ADMIN)).rejects.toThrow(/more than 5% above/);
    const saved = await recordActualPrice(deps, sr.id, { actualProductInr: 1_060_000, customerApprovedOverage: true }, ADMIN);
    expect(saved.priceAdjustment).toMatchObject({ differenceInr: 60_000, customerApprovedOverage: true });
    // Exactly +5% is within the allowance.
    await expect(recordActualPrice(deps, sr.id, { actualProductInr: 1_050_000 }, ADMIN)).resolves.toBeTruthy();
  });

  it('the price difference is a pure agent reimbursement, never taxed; for a customer abroad the carrier and forwarding are exports', async () => {
    const { deps, shipmentId } = await shipped(1_030_000);
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: shipmentId, pricing: { internationalShippingInr: 300_000, applyPackagingFee: true, taxes: [{ label: 'GST', ratePct: 18 }] } }, ADMIN);
    // Tax adviser (Dec 2026): forwarding & consolidation and the carrier charge are zero-rated exports for a customer abroad.
    expect(q.lines.find((l) => l.code === 'TAX')!.amount).toBe(0);
    expect(q.lines.some((l) => l.code === 'PRICE_ADJUSTMENT')).toBe(true);
  });

  it('customers see the item\'s shop invoice through their locker item', async () => {
    const t = await paidRequest();
    await t.upload('INVOICE', SAMPLES.pdf, 'application/pdf');
    const current = await t.deps.repos.shoppingRequests.getOrThrow(t.sr.id);
    await adminUpdateRequest(t.deps, t.sr.id, { expectedVersion: current.version, status: 'PURCHASED' }, ADMIN);
    const [item] = await t.deps.repos.items.listAllByOwner('u1');
    expect((await getItemInvoiceUrl(t.deps, 'u1', item!.id)).url).toMatch(/^https:\/\/s3\.test\/shopping\//);
  });
});
