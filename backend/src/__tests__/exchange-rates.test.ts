import { describe, expect, it } from 'vitest';
import { AED_PER_USD, FrankfurterFxProvider, type FxProvider } from '../integrations/fx';
import { updateConfig } from '../services/config';
import { updateExchangeRates } from '../services/exchange-rates';
import { ADMIN, testDeps } from './helpers';

const market = (inrPerUnit: Record<string, number>): FxProvider => ({ fetch: async () => ({ inrPerUnit, asOf: '2026-10-15', source: 'ECB reference rates (via Frankfurter)' }) });
const MARKET = { USD: 84, GBP: 110, EUR: 92, JPY: 0.56, AUD: 55, CAD: 61, SGD: 65, AED: 84 / AED_PER_USD };

describe('Frankfurter provider', () => {
  it('converts units-per-INR into INR per unit and derives AED from the USD peg', async () => {
    let url = '';
    const http = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ amount: 1, base: 'INR', date: '2026-10-15', rates: { USD: 0.0119, JPY: 1.79, EUR: 0.0109 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const q = await new FrankfurterFxProvider('https://fx.test/v1', http).fetch(['INR', 'USD', 'JPY', 'AED']);
    expect(url).toBe('https://fx.test/v1/latest?base=INR&symbols=JPY,USD');
    expect(q.asOf).toBe('2026-10-15');
    expect(q.inrPerUnit.USD).toBeCloseTo(84.0336, 3);
    expect(q.inrPerUnit.JPY).toBeCloseTo(0.5587, 3);
    expect(q.inrPerUnit.AED).toBeCloseTo(84.0336 / 3.6725, 3);
    expect(q.inrPerUnit.EUR).toBeUndefined(); // not requested
  });

  it('rejects error responses and unexpected payloads', async () => {
    const bad = (body: unknown, status = 200) => new FrankfurterFxProvider('https://fx.test', (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch);
    await expect(bad({}, 503).fetch(['USD'])).rejects.toThrow(/HTTP 503/);
    await expect(bad({ base: 'EUR', date: 'x', rates: {} }).fetch(['USD'])).rejects.toThrow(/Unexpected/);
  });
});

describe('daily exchange-rate update', () => {
  it('also keeps the calculator\'s and the currency switcher\'s currencies up to date when they are not in the supported list', async () => {
    const { deps } = testDeps();
    // An older saved configuration without CAD (as on dev).
    await updateConfig(deps, { expectedVersion: 0, supportedCurrencies: ['INR', 'USD', 'GBP'] }, ADMIN);
    let asked: string[] = [];
    const provider: FxProvider = { fetch: async (c) => { asked = c; return { inrPerUnit: MARKET, asOf: '2026-10-15', source: 'test' }; } };
    const r = await updateExchangeRates(deps, provider);
    // …and EUR, which the public currency switcher offers beside the six destination currencies.
    expect(asked.sort()).toEqual(['AED', 'AUD', 'CAD', 'EUR', 'GBP', 'JPY', 'SGD', 'USD']);
    expect(r.status).toBe('UPDATED');
    const c = await deps.repos.config.get();
    expect(c.exchangeRates.CAD).toBe(59.78); // 61 × (1 − 2%)
    expect(c.supportedCurrencies).toEqual(['INR', 'USD', 'GBP']); // what customers can choose is untouched
  });

  it('applies the margin, records the source and audits the change', async () => {
    const { deps } = testDeps();
    const r = await updateExchangeRates(deps, market(MARKET));
    expect(r.status).toBe('UPDATED');
    const c = await deps.repos.config.get();
    expect(c.exchangeRates.USD).toBe(82.32); // 84 × (1 − 2%)
    expect(c.exchangeRates.JPY).toBe(0.5488);
    expect(c.exchangeRates.AED).toBeCloseTo(22.4153, 3);
    expect(c.exchangeRatesSource).toBe('ECB reference rates (via Frankfurter), 2026-10-15, margin 2%');
    expect(c.version).toBe(1);
    const actions = (await deps.repos.audit.recent({ limit: 5 })).items.map((a) => a.action);
    expect(actions).toContain('config.exchange_rates_updated');
    // Same rates again: nothing to change, no new version.
    expect((await updateExchangeRates(deps, market(MARKET))).status).toBe('UNCHANGED');
    expect((await deps.repos.config.get()).version).toBe(1);
  });

  it('holds a currency that moves more than allowed and alerts the team', async () => {
    const { deps, email } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com'], exchangeRates: { USD: 82, JPY: 0.55 } }, ADMIN);
    const r = await updateExchangeRates(deps, market({ USD: 84, JPY: 0.40 })); // JPY −28%
    expect(Object.keys(r.applied)).toEqual(['USD']);
    expect(r.held.JPY).toMatchObject({ current: 0.55, proposed: 0.392 });
    expect((await deps.repos.config.get()).exchangeRates.JPY).toBe(0.55);
    const alert = email.outbox.find((m) => m.subject.includes('held for review'))!;
    expect(alert.to).toBe('ops@rootslocker.com');
    expect(alert.text).toContain('JPY: current 0.55, new 0.392');
  });

  it('keeps existing rates when the source fails, and respects the off switch (except "Update now")', async () => {
    const { deps } = testDeps();
    const failing: FxProvider = { fetch: async () => { throw new Error('timeout'); } };
    expect(await updateExchangeRates(deps, failing)).toMatchObject({ status: 'FAILED', error: 'timeout' });
    await updateConfig(deps, { expectedVersion: 0, fxAutoUpdate: { enabled: false, marginPct: 2, maxDailyChangePct: 5 } }, ADMIN);
    expect((await updateExchangeRates(deps, market(MARKET))).status).toBe('DISABLED');
    expect((await updateExchangeRates(deps, market(MARKET), { actor: ADMIN, manual: true })).status).toBe('UPDATED');
  });

  it('records manual rate edits as the source', async () => {
    const { deps } = testDeps();
    const c = await updateConfig(deps, { expectedVersion: 0, exchangeRates: { USD: 83 } }, ADMIN);
    expect(c.exchangeRatesSource).toBe('Manual edit by admin@test');
  });
});
