import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, WALK_IN_OWNER } from '@rootslocker/shared';
import { updateConfig } from '../services/config';
import { buildInvoicePdf } from '../services/invoices';
import { createWalkInInvoice, listWalkInInvoices, walkInInvoiceFile } from '../services/walk-in-invoices';
import { ADMIN, testDeps } from './helpers';

const GST = { gstin: '32AAAAA0000A1ZB', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599' }, exportZeroRated: true };
const BUSINESS = { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: '12 Example Road, Kochi, Kerala 682001', supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kochi' };
const KOCHI = { line1: '14 MG Road', city: 'Kochi', stateCode: '32', pincode: '682011' };
const CHENNAI = { line1: '7 Anna Salai', city: 'Chennai', stateCode: '33', pincode: '600002' };

async function setup(gst: typeof GST | null = GST) {
  const t = testDeps('2026-12-18T09:00:00.000Z');
  await updateConfig(t.deps, { expectedVersion: 0, ...(gst ? { gst } : {}), business: BUSINESS }, ADMIN);
  return t;
}

const input = (over: Record<string, unknown> = {}) => ({
  requestId: 'req-00000001',
  customerName: 'Anil Kumar',
  phone: '+91 98470 12345',
  pickup: KOCHI,
  delivery: CHENNAI,
  lines: [{ service: 'PICKUP_DELIVERY', amountInr: 118_000 }],
  paymentMethod: 'CASH',
  ...over,
});

describe('walk-in invoices', () => {
  it('issues a domestic GST invoice for a customer with no account, numbered in the D series', async () => {
    const { deps } = await setup();
    const inv = await createWalkInInvoice(deps, input(), ADMIN);
    expect(inv).toMatchObject({ invoiceNumber: 'RL/26-27/D/00001', series: 'D', userId: WALK_IN_OWNER, supply: 'INTRA_STATE', placeOfSupply: '32-Kerala', taxBasis: 'INCLUSIVE_RATES' });
    expect(inv.customer).toMatchObject({ name: 'Anil Kumar', email: '', phone: '+91 98470 12345', country: 'IN', stateCode: '32', address: '14 MG Road, Kochi, Kerala 682011' });
    // ₹1,180 including GST at 18%: ₹1,000 taxable, ₹90 CGST and ₹90 SGST.
    expect(inv.totals).toMatchObject({ taxable: 100_000, cgst: 9_000, sgst: 9_000, igst: 0, total: 118_000 });
    expect(inv.lines[0]).toMatchObject({ description: 'Pickup and delivery', sac: '996511', kind: 'LOCAL_PICKUP' });
    expect(inv.charged).toEqual({ amount: 118_000, currency: 'INR' });
    expect(inv.walkIn).toMatchObject({ phone: '+91 98470 12345', pickup: KOCHI, delivery: CHENNAI, billTo: 'PICKUP', paymentMethod: 'CASH', pricesIncludeGst: true, issuedBy: 'admin@test' });
    expect(inv.orderNumber).toMatch(/^WI-/);
    expect(inv.paymentRef).toBe('Cash');
    // The same series as customers' domestic invoices: the next one takes number 2.
    expect(await deps.repos.invoices.nextSequence('2026-27', 'D')).toBe(2);
  });

  it('adds GST on top when the prices exclude it, and charges IGST for a customer billed in another state', async () => {
    const { deps } = await setup();
    const inv = await createWalkInInvoice(deps, input({ billTo: 'DELIVERY', pricesIncludeGst: false, lines: [{ service: 'PICKUP_DELIVERY', amountInr: 50_000 }, { service: 'PACKING', description: 'Bubble wrap and box', amountInr: 20_000 }] }), ADMIN);
    expect(inv).toMatchObject({ supply: 'INTER_STATE', placeOfSupply: '33-Tamil Nadu', taxBasis: 'QUOTATION_TAX_LINES' });
    expect(inv.totals).toMatchObject({ taxable: 70_000, cgst: 0, sgst: 0, igst: 12_600, total: 82_600 });
    expect(inv.lines.map((l) => l.description)).toEqual(['Pickup and delivery', 'Bubble wrap and box']);
    expect(inv.customer.address).toContain('Chennai');
  });

  it('prints the GSTIN of a registered customer and refuses one from another state than the billing address', async () => {
    const { deps } = await setup();
    await expect(createWalkInInvoice(deps, input({ gstin: '29AAAAA0000A1ZY' }), ADMIN)).rejects.toThrow(/registered in Karnataka/);
    const inv = await createWalkInInvoice(deps, input({ requestId: 'req-00000002', gstin: '32aaaaa0000a1zb', lines: [{ service: 'DOMESTIC_SHIPPING', amountInr: 59_000 }] }), ADMIN);
    expect(inv.customer.gstin).toBe('32AAAAA0000A1ZB');
    expect(inv.lines[0]).toMatchObject({ description: 'Shipping within India (courier)', sac: '996812', taxStatus: 'INTRA_STATE' });
  });

  it('returns the same invoice for the same request, so a double click never takes a second number', async () => {
    const { deps } = await setup();
    const a = await createWalkInInvoice(deps, input(), ADMIN);
    const b = await createWalkInInvoice(deps, input({ customerName: 'Someone else' }), ADMIN);
    expect(b).toEqual(a);
    expect((await listWalkInInvoices(deps)).items).toHaveLength(1);
  });

  it('checks the phone, PIN code, state and amounts, and needs the GST settings', async () => {
    const { deps } = await setup();
    await expect(createWalkInInvoice(deps, input({ phone: '98470 12345' }), ADMIN)).rejects.toThrow(/invalid/i);
    await expect(createWalkInInvoice(deps, input({ pickup: { ...KOCHI, pincode: '68201' } }), ADMIN)).rejects.toThrow(/invalid/i);
    await expect(createWalkInInvoice(deps, input({ delivery: { ...CHENNAI, stateCode: '99' } }), ADMIN)).rejects.toThrow(/invalid/i);
    await expect(createWalkInInvoice(deps, input({ lines: [] }), ADMIN)).rejects.toThrow(/invalid/i);
    await expect(createWalkInInvoice(deps, input({ lines: [{ service: 'PICKUP_DELIVERY', amountInr: 0 }] }), ADMIN)).rejects.toThrow(/invalid/i);
    const unset = await setup(null);
    await expect(createWalkInInvoice(unset.deps, input(), ADMIN)).rejects.toMatchObject({ code: 'GST_NOT_CONFIGURED' });
  });

  it('prints the phone, pickup and delivery addresses on the PDF; only walk-in invoices download here', async () => {
    const { deps } = await setup();
    const inv = await createWalkInInvoice(deps, input({ paymentMethod: 'UPI', paymentReference: '412345678901' }), ADMIN);
    const pdf = buildInvoicePdf(inv).toString('latin1');
    for (const s of ['TAX INVOICE', 'Anil Kumar', '+91 98470 12345', 'Pickup from', 'Deliver to', '7 Anna Salai, Chennai, Tamil Nadu 600002', 'UPI 412345678901', 'Reference']) expect(pdf).toContain(s);
    expect((await walkInInvoiceFile(deps, inv.id)).filename).toBe('RootsLocker-invoice-RL-26-27-D-00001.pdf');
    await expect(walkInInvoiceFile(deps, 'not-a-walk-in')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('is open to operations and finance staff', () => {
    expect(ROLE_PERMISSIONS.OPERATIONS).toContain('invoices:create_walk_in');
    expect(ROLE_PERMISSIONS.FINANCE).toContain('invoices:create_walk_in');
    expect(ROLE_PERMISSIONS.AUDITOR).not.toContain('invoices:create_walk_in');
  });
});
