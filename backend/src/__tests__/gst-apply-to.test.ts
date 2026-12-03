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
    expect(gst(OFF_CARRIER)).toBe('GST at 18% (CGST 9% + SGST 9%) is added to our fees (including the shipping handling fee) and domestic shipping within India and shown on your quotation.');
    expect(gst({ serviceCharges: true, carrierCharges: true, domesticShipping: false, productPrice: false })).toBe('GST at 18% (CGST 9% + SGST 9%) is added to the shipping charge and our fees and shown on your quotation.');
    expect(gst({ serviceCharges: false, carrierCharges: false, domesticShipping: false, productPrice: false })).toBe('');
  });
});
