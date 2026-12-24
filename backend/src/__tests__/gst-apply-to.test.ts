import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@rootslocker/shared';
import { getConfig, getPublicConfig, updateConfig } from '../services/config';
import { gstSentence } from '../services/legal-defaults';
import { ADMIN, testDeps } from './helpers';

const OFF_CARRIER = { serviceCharges: true, carrierCharges: false, domesticShipping: true, productPrice: false };

describe('Admin → GST on (which kinds of charge carry GST)', () => {
  it('defaults to every kind of charge (tax adviser, Dec 2026): service, carrier, domestic shipping and goods we sell', async () => {
    const { deps } = testDeps();
    expect((await getPublicConfig(deps)).gstApplyTo).toEqual({ serviceCharges: true, carrierCharges: true, domesticShipping: true, productPrice: true });
  });

  it('is saved by the admin, audited with the configuration, and served to the calculator', async () => {
    const { deps } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, gst: { ...DEFAULT_CONFIG.gst, applyTo: OFF_CARRIER } }, ADMIN);
    expect((await getConfig(deps)).gst.applyTo).toEqual(OFF_CARRIER);
    expect((await getPublicConfig(deps)).gstApplyTo).toEqual(OFF_CARRIER);
  });

  it('settings saved before the switches existed get the defaults', async () => {
    const { deps } = testDeps();
    const { applyTo: _drop, ...older } = DEFAULT_CONFIG.gst;
    await updateConfig(deps, { expectedVersion: 0, gst: older }, ADMIN);
    expect((await getPublicConfig(deps)).gstApplyTo.carrierCharges).toBe(true);
  });

  it('the policy pages say what GST is charged on', () => {
    const gst = (applyTo: typeof OFF_CARRIER) => gstSentence({ gst: { ...DEFAULT_CONFIG.gst, applyTo } });
    const abroad = 'For customers outside India, our fees and the shipping charge are exports without GST, except storage and hub services in Kerala, which carry CGST + SGST.';
    const agent = 'We do not add GST to the cost of products we buy for you as your agent.';
    const tail = 'where it applies, as CGST + SGST or IGST depending on the place of supply, and shown on your quotation.';
    expect(gst(OFF_CARRIER)).toBe(`GST at 18% is added to our fees (including the shipping handling fee) and domestic shipping within India ${tail} ${abroad} ${agent}`);
    expect(gst({ serviceCharges: true, carrierCharges: true, domesticShipping: false, productPrice: false })).toBe(`GST at 18% is added to our fees (including the shipping handling fee) and the carrier’s shipping charge ${tail} ${abroad} ${agent}`);
    // Production, Dec 2026: our fees and the goods we sell (their prices include GST, so nothing is added to them).
    expect(gst({ serviceCharges: true, carrierCharges: false, domesticShipping: false, productPrice: true })).toBe(`GST at 18% is added to our fees (including the shipping handling fee) ${tail} ${abroad} Prices of goods we sell (Shop products and hampers) include GST. ${agent}`);
    expect(gst({ serviceCharges: false, carrierCharges: false, domesticShipping: false, productPrice: false })).toBe(agent);
  });

  it('the policy pages drop the export wording when exports are not zero-rated, and say nothing at 0%', () => {
    expect(gstSentence({ gst: { ...DEFAULT_CONFIG.gst, exportZeroRated: false } })).not.toContain('exports without GST');
    expect(gstSentence({ gst: { ...DEFAULT_CONFIG.gst, defaultRatePct: 0 } })).toBe('');
  });
});

describe('text saved before Dec 2026', () => {
  it('outdated carrier notes and the officer placeholder are replaced; other saved text is kept', async () => {
    const { deps } = testDeps();
    const india = DEFAULT_CONFIG.carriers.find((c) => c.code === 'INDIA_POST')!;
    const business = { ...DEFAULT_CONFIG.business, grievanceOfficerName: 'Grievance Officer' };
    const saved = await updateConfig(deps, { expectedVersion: 0, business, carriers: [{ ...india, extraCharges: ['Customs clearance and origin handling are charged separately', 'GST is added to the final invoice', '₹750 per item'] }] }, ADMIN);
    const c = await getConfig(deps);
    expect(c.business.grievanceOfficerName).toBe('Manager');
    expect(c.carriers[0]!.extraCharges).toEqual(['₹750 per item']);
    await updateConfig(deps, { expectedVersion: saved.version, business: { ...business, grievanceOfficerName: 'A Real Name' } }, ADMIN);
    expect((await getConfig(deps)).business.grievanceOfficerName).toBe('A Real Name');
  });
});
