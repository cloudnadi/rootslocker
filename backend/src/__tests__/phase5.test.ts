import { describe, expect, it } from 'vitest';
import { DEFAULT_COURIERS } from '@rootslocker/shared';
import { PdfDocument, latin1, textWidth } from '../lib/pdf';
import { alertMissingPhotos, dueReminderStage, sendStorageReminders } from '../services/jobs';
import { getCustomerItem, presignInvoice, presignReceivePhoto, receivePackage, registerExpectedPackage, registerExpectedPackages } from '../services/locker';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { createShoppingRequest, adminUpdateRequest } from '../services/shopping';
import { recordPayment } from '../services/payments';
import { getPublicConfig, updateConfig } from '../services/config';
import { buildReceiptPdf, customerReceipt, plain } from '../services/receipts';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const pkg = (n: number, extra: Record<string, unknown> = {}) => ({ seller: `Seller ${n}`, productDescription: `Cotton kurta ${n}`, packageCount: 1, ...extra });

describe('registering several expected packages at once', () => {
  it('creates one item per package, with courier and invoice', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const invoice = (await presignInvoice(deps, 'u1', { contentType: 'application/pdf', contentLength: 1000 })).key;
    expect(invoice).toMatch(/^customers\/u1\/invoices\/.+\.pdf$/);
    const res = await registerExpectedPackages(deps, 'u1', { packages: [pkg(1, { courier: 'Delhivery', invoiceKey: invoice }), pkg(2, { courier: 'India Post' }), pkg(3)] }, actor('u1'));
    expect(res.items).toHaveLength(3);
    expect(res.items.map((i) => i.seller)).toEqual(['Seller 1', 'Seller 2', 'Seller 3']);
    expect(res.items[0]).toMatchObject({ status: 'EXPECTED', courier: 'DELHIVERY', invoiceKey: invoice }); // stored as the master-list code
    expect(res.items[2]).not.toHaveProperty('courier');
    const view = await getCustomerItem(deps, 'u1', res.items[0]!.id);
    expect(view.courier).toBe('DELHIVERY');
  });

  it('creates nothing when one package is invalid (all or none)', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    await customer(deps, 'u2');
    const others = (await presignInvoice(deps, 'u2', { contentType: 'image/png', contentLength: 10 })).key;
    // package 2 points at somebody else's invoice
    await expect(registerExpectedPackages(deps, 'u1', { packages: [pkg(1), pkg(2, { invoiceKey: others })] }, actor('u1'))).rejects.toThrow(/package 2/);
    // package 2 has no seller
    await expect(registerExpectedPackages(deps, 'u1', { packages: [pkg(1), { productDescription: 'x', packageCount: 1 }] }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    expect((await deps.repos.items.listAllByOwner('u1')).length).toBe(0);
  });

  it('accepts only the listed couriers and at most 10 packages', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    expect(DEFAULT_COURIERS.map((c) => c.name)).toEqual(['Delhivery', 'Blue Dart', 'DTDC', 'Ecom Express', 'India Post', 'Amazon', 'Flipkart/Ekart', 'Other']);
    await expect(registerExpectedPackages(deps, 'u1', { packages: [pkg(1, { courier: 'Pigeon Post' })] }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(registerExpectedPackages(deps, 'u1', { packages: Array.from({ length: 11 }, (_, i) => pkg(i)) }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(registerExpectedPackages(deps, 'u1', { packages: [] }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    expect((await registerExpectedPackages(deps, 'u1', { packages: Array.from({ length: 10 }, (_, i) => pkg(i)) }, actor('u1'))).items).toHaveLength(10);
  });

  it('the single-package call still works', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const one = await registerExpectedPackage(deps, 'u1', { ...pkg(1), courier: 'DTDC' }, actor('u1'));
    expect(one).toMatchObject({ seller: 'Seller 1', courier: 'DTDC', status: 'EXPECTED' });
  });
});

describe('invoice upload', () => {
  it('accepts PDF, JPG and PNG up to 10 MB', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    for (const [type, ext] of [['application/pdf', 'pdf'], ['image/jpeg', 'jpg'], ['image/png', 'png']] as const) {
      expect((await presignInvoice(deps, 'u1', { contentType: type, contentLength: 10 * 1024 * 1024 })).key).toMatch(new RegExp(`\\.${ext}$`));
    }
  });
  it('rejects other types, empty files and files over 10 MB', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    await expect(presignInvoice(deps, 'u1', { contentType: 'image/webp', contentLength: 100 })).rejects.toMatchObject({ details: [expect.objectContaining({ message: expect.stringMatching(/PDF, JPG or PNG/) })] });
    await expect(presignInvoice(deps, 'u1', { contentType: 'text/html', contentLength: 100 })).rejects.toThrow();
    await expect(presignInvoice(deps, 'u1', { contentType: 'application/pdf', contentLength: 10 * 1024 * 1024 + 1 })).rejects.toMatchObject({ details: [expect.objectContaining({ message: expect.stringMatching(/10 MB/) })] });
    await expect(presignInvoice(deps, 'u1', { contentType: 'application/pdf', contentLength: 0 })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('PDF receipts', () => {
  async function paid(currency: 'JPY' | 'INR' = 'JPY') {
    const t = testDeps();
    await updateConfig(t.deps, { expectedVersion: 0, exchangeRates: { JPY: 0.5 }, business: { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: '12 Example Road, Kochi, Kerala 682001', supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kochi, Kerala' } }, ADMIN);
    await customer(t.deps, 'u1', 'JP', currency);
    const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
    await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
    const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850000, applyServiceFee: true, taxes: [{ label: 'GST 18%', ratePct: 18 }] }, displayCurrency: currency }, ADMIN);
    await sendQuotation(t.deps, q.id, ADMIN);
    const total = (await t.deps.repos.quotations.getOrThrow(q.id)).totalDisplay;
    const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: total, expectedCurrency: 'INR' }, actor('u1'));
    return { ...t, payment, q };
  }
  const text = (b: Buffer) => b.toString('latin1');

  it('is a valid PDF with the company, payment, order, lines, tax, amounts, currency and date', async () => {
    const { deps, payment } = await paid();
    await recordPayment(deps, payment.id, { status: 'PAID', providerReference: 'BANK-1' }, ADMIN);
    const r = await customerReceipt(deps, 'u1', payment.id);
    expect(r.contentType).toBe('application/pdf');
    expect(r.filename).toBe(`RootsLocker-receipt-${payment.paymentId}.pdf`);
    const pdf = Buffer.from(r.contentBase64, 'base64');
    const s = text(pdf);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Type /Catalog');
    // Parentheses are escaped inside PDF strings, so "Total (INR)" appears as "Total \\(INR\\)".
    for (const needle of ['ROOTSLOCKER GLOBAL PRIVATE LIMITED', '12 Example Road', 'PAYMENT RECEIPT', payment.paymentId, 'Items and services', 'GST 18%', 'Total \\(INR\\)', 'All amounts are billed in INR', ' UTC']) {
      expect(s, needle).toContain(needle);
    }
    expect(s).toContain((await deps.repos.orders.getOrThrow(payment.orderId)).orderNumber);
    // xref offsets point at "N 0 obj"
    const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const firstObj = /0000000000 65535 f \n(\d{10})/.exec(s)![1]!;
    expect(s.slice(Number(firstObj), Number(firstObj) + 7)).toBe('1 0 obj');
  });

  it('is only available for paid payments, and only to their owner', async () => {
    const { deps, payment } = await paid();
    await expect(customerReceipt(deps, 'u1', payment.id)).rejects.toMatchObject({ statusCode: 404 }); // still PENDING
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    await customer(deps, 'u2');
    await expect(customerReceipt(deps, 'u2', payment.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(customerReceipt(deps, 'u1', payment.id)).resolves.toBeTruthy();
  });

  it('prints INR payments without an exchange rate line, and hides an unconfigured address', async () => {
    const { deps, payment } = await paid('INR');
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const pdf = Buffer.from((await customerReceipt(deps, 'u1', payment.id)).contentBase64, 'base64');
    expect(text(pdf)).not.toContain('Exchange rate used');
    const order = await deps.repos.orders.getOrThrow(payment.orderId);
    const none = buildReceiptPdf({ company: { legalName: 'ACME', registeredAddress: 'ADDRESS TO BE CONFIGURED', supportEmail: 's@x.com' }, customer: { name: 'A', email: 'a@x.com' }, payment: { ...payment, status: 'PAID' }, order });
    expect(text(none)).not.toContain('TO BE CONFIGURED');
    expect(text(none)).toContain('No tax line on this payment');
  });

  it('spells out currency symbols the PDF fonts cannot draw', () => {
    expect(latin1('₹1,000 ¥500 €5 – “x”')).toBe('INR 1,000 JPY 500 EUR 5 - "x"');
    expect(plain(123456, 'INR')).toBe('INR 1,234.56');
    expect(plain(5000, 'JPY')).toBe('JPY 5,000');
    const doc = new PdfDocument();
    doc.text('(parens) \\ and ₹', 10, 10);
    expect(doc.build({ title: 'T (1)' }).toString('latin1')).toContain('(\\(parens\\) \\\\ and INR )');
    expect(textWidth('0000', 10)).toBeCloseTo(22.24, 1);
  });
});

describe('storage reminders (mocked clock)', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 8, 1, 3, 30) + n * 86_400_000);

  it('picks the reminder by whole calendar days left', () => {
    const deadline = '2026-09-11T12:00:00.000Z';
    expect(dueReminderStage(deadline, day(1))).toBeUndefined(); // 9 days left (Sep 2)
    expect(dueReminderStage(deadline, day(2))).toBeUndefined(); // 8 days
    expect(dueReminderStage(deadline, day(3))).toBe('FIRST'); // 7 days
    expect(dueReminderStage(deadline, day(8))).toBe('FIRST'); // 2 days
    expect(dueReminderStage(deadline, day(9))).toBe('FINAL'); // 1 day
    expect(dueReminderStage(deadline, day(9.7))).toBe('FINAL');
    expect(dueReminderStage(deadline, day(10))).toBe('FINAL'); // the day itself, still before the deadline
    expect(dueReminderStage(deadline, day(10.6))).toBeUndefined(); // ended
    expect(dueReminderStage('not a date', day(1))).toBeUndefined();
    expect(dueReminderStage(deadline, day(5), 0)).toBeUndefined(); // first reminder switched off
    expect(dueReminderStage(deadline, day(9), 0)).toBe('FINAL');
  });

  async function storedItem() {
    const t = testDeps('2026-09-01T03:30:00.000Z');
    const u = await customer(t.deps, 'u1');
    const item = await receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Kurta', weightGrams: 400, condition: 'GOOD' }, ADMIN);
    const deadline = (await t.deps.repos.items.getOrThrow(item.id)).storageDeadline!;
    return { ...t, item, deadline };
  }
  const subjects = (email: { outbox: { subject: string }[] }) => email.outbox.map((m) => m.subject).filter((s) => s.startsWith('Free storage'));

  it('sends one e-mail 7 days before and one 1 day before, once each', async () => {
    const { deps, advance, email, deadline } = await storedItem();
    const daysToDeadline = Math.round((new Date(deadline).getTime() - Date.parse('2026-09-01T03:30:00.000Z')) / 86_400_000);
    advance(daysToDeadline - 8);
    expect((await sendStorageReminders(deps)).sent).toBe(0); // 8 days left
    advance(1);
    expect((await sendStorageReminders(deps)).sent).toBe(1); // 7 days left
    expect((await sendStorageReminders(deps)).sent).toBe(0); // same day again
    for (let i = 0; i < 5; i++) { advance(1); expect((await sendStorageReminders(deps)).sent).toBe(0); } // 6..2 days left
    advance(1);
    expect((await sendStorageReminders(deps)).sent).toBe(1); // 1 day left
    expect((await sendStorageReminders(deps)).sent).toBe(0);
    expect(subjects(email)).toEqual(['Free storage ends soon', 'Free storage ends tomorrow']);
    advance(3);
    expect((await sendStorageReminders(deps)).sent).toBe(0); // ended: nothing more
  });

  it('a late-starting job sends only the final reminder, and a legacy 7-day record is not repeated', async () => {
    const { deps, advance, email, item, deadline } = await storedItem();
    const daysToDeadline = Math.round((new Date(deadline).getTime() - Date.parse('2026-09-01T03:30:00.000Z')) / 86_400_000);
    // legacy audit entry from the old single-reminder job (no stage field)
    await deps.repos.audit.add({ id: `${item.id}-${deadline}`, actorId: 'system', actorType: 'SYSTEM', action: 'storage.reminder.sent', entityType: 'LOCKER_ITEM', entityId: item.id, subjectUserId: 'u1', newValue: { deadline }, timestamp: new Date().toISOString() });
    advance(daysToDeadline - 5);
    expect((await sendStorageReminders(deps)).sent).toBe(0); // 5 days left: first reminder already sent the old way
    advance(4);
    expect((await sendStorageReminders(deps)).sent).toBe(1);
    expect(subjects(email)).toEqual(['Free storage ends tomorrow']);
  });
});

describe('receiving a parcel needs photos', () => {
  const base = (lockerId: string | undefined) => ({ lockerId, productName: 'Kurta', weightGrams: 400, condition: 'GOOD' });

  it('refuses a parcel with no photo and no reason', async () => {
    const t = testDeps();
    const u = await customer(t.deps, 'u1');
    await expect(receivePackage(t.deps, base(u.lockerId), ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('stores the photos taken while receiving', async () => {
    const t = testDeps();
    const u = await customer(t.deps, 'u1');
    const up = await presignReceivePhoto(t.deps, u.lockerId!, { kind: 'EXTERIOR', contentType: 'image/png', contentLength: 100 });
    const item = await receivePackage(t.deps, { ...base(u.lockerId), photos: [{ photoId: up.photoId, kind: 'EXTERIOR', key: up.key }] }, ADMIN);
    expect(item.photos).toHaveLength(1);
    expect(item.photoOverride).toBeUndefined();
  });

  it('rejects a photo that belongs to another locker', async () => {
    const t = testDeps();
    const u = await customer(t.deps, 'u1');
    await expect(receivePackage(t.deps, { ...base(u.lockerId), photos: [{ photoId: 'photo-id-0001', kind: 'EXTERIOR', key: 'lockers/ROOTS-999999/incoming/exterior-x.png' }] }, ADMIN)).rejects.toThrow(/does not belong/);
  });

  it('records an override reason, and the audit log says it was received without photos', async () => {
    const t = testDeps();
    const u = await customer(t.deps, 'u1');
    const item = await receivePackage(t.deps, { ...base(u.lockerId), noPhotosReason: 'Camera broken' }, ADMIN);
    expect(item.photoOverride).toMatchObject({ reason: 'Camera broken' });
    const log = await t.deps.repos.audit.forEntity('LOCKER_ITEM', item.id);
    expect(log.some((a) => a.action === 'package.received_without_photos')).toBe(true);
  });

  it('tells staff once about a parcel still without photos after 24 hours', async () => {
    const t = testDeps('2026-09-01T03:30:00.000Z');
    await updateConfig(t.deps, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com'] }, ADMIN);
    const u = await customer(t.deps, 'u1');
    // An older parcel received before photos were required: no photos, no override.
    const old = await receivePackage(t.deps, { ...base(u.lockerId), noPhotosReason: 'fixture' }, ADMIN);
    const { photoOverride: _drop, ...bare } = await t.deps.repos.items.getOrThrow(old.id);
    await t.deps.repos.items.save(bare);
    expect(await alertMissingPhotos(t.deps)).toEqual({ missing: 0, emailed: 0 }); // not 24 hours yet
    t.advance(2);
    expect(await alertMissingPhotos(t.deps)).toEqual({ missing: 1, emailed: 1 });
    expect(t.email.outbox.some((m) => m.subject.includes('have no photos'))).toBe(true);
    expect(await alertMissingPhotos(t.deps)).toEqual({ missing: 0, emailed: 0 }); // once per parcel
  });
});

describe('the destination list lives in one place only', () => {
  it('is not an admin setting any more: it is absent from the configuration, even if an old copy was saved', async () => {
    const t = testDeps();
    const cfg = await t.deps.repos.config.get();
    await t.deps.repos.config.save({ ...cfg, supportedCountries: ['JP'] } as never, cfg.version);
    expect(await t.deps.repos.config.get()).not.toHaveProperty('supportedCountries');
    expect(await getPublicConfig(t.deps)).not.toHaveProperty('supportedCountries');
  });
});
