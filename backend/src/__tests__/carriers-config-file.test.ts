import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RATE_DATASETS, estimateShipment, zoneRateInr, type CarrierConfig } from '@rootslocker/shared';
import { updateConfig } from '../services/config';
import { testDeps } from './helpers';

// docs/rate-data/carriers-config.json is the "Carriers" JSON to paste into Admin → Configuration, built from
// shared/src/data/rate-card.json. These tests keep the two from drifting apart.
const file = JSON.parse(readFileSync(resolve(__dirname, '../../../docs/rate-data/carriers-config.json'), 'utf8')) as CarrierConfig[];
const ADMIN = { type: 'ADMIN' as const, id: 'a', email: 'a@x.com' };

describe('docs/rate-data/carriers-config.json', () => {
  it('is accepted by the admin configuration validation', async () => {
    const { deps } = testDeps();
    const saved = await updateConfig(deps, { expectedVersion: 0, carriers: file }, ADMIN);
    expect(saved.carriers.map((c) => [c.code, c.enabled])).toEqual([['INDIA_POST', true], ['DHL', false], ['FEDEX', false], ['UPS', false]]);
  });

  it('has the same prices as the rate card for every destination and weight step', () => {
    for (const c of file.filter((x) => x.rateCard.length)) {
      const ds = RATE_DATASETS.find((d) => d.carrierCode === c.code)!;
      for (const [dest, lane] of Object.entries(ds.rates)) {
        const zone = c.rateCard.find((z) => z.countries.includes(dest));
        expect(zone, `${c.code} ${dest} zone`).toBeDefined();
        for (const [kg, paise] of Object.entries(lane!.byWeightKg)) expect(zoneRateInr(zone!, Number(kg)), `${c.code} ${dest} ${kg} kg`).toBe(paise);
      }
    }
  });

  it('prices the same through the estimator whether the data comes from the rate card or from this file', () => {
    const india = file.find((c) => c.code === 'INDIA_POST')!;
    const viaFile = estimateShipment({ destinationCountry: 'JP', actualWeightKg: 5, contents: 'GENERAL', service: 'ECONOMY' }, { stage: 'dev', handlingFee: { pct: 10, minInr: 9900 }, datasets: [], carriers: [india] }).services[0]!;
    const viaCard = estimateShipment({ destinationCountry: 'JP', actualWeightKg: 5, contents: 'GENERAL', service: 'ECONOMY' }, { stage: 'dev', handlingFee: { pct: 10, minInr: 9900 }, today: new Date('2026-12-01T10:00:00Z'), carriers: [india] }).services[0]!;
    expect(viaFile.carrierAmountInr).toBe(319800);
    expect(viaCard.carrierAmountInr).toBe(319800);
    // India Post: 7.5% shipping handling (7.5% of ₹3,198 = ₹240, above the ₹99 minimum), the platform-wide forwarding fee (no own fee), valid to 15 Jan 2027, 5–10 days.
    expect(viaFile.handlingFeeInr).toBe(24000);
    expect(viaCard.handlingFeeInr).toBe(24000);
    expect(india).toMatchObject({ shippingHandlingFeePct: 7.5, validUntil: '2027-01-15' });
    expect(file.every((c) => !('forwardingFeeInr' in c))).toBe(true);
    expect(india.rateCard.every((z) => z.estimatedDays?.min === 5 && z.estimatedDays.max === 10)).toBe(true);
  });
});
