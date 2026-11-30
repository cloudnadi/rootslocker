import { afterEach, describe, expect, it } from 'vitest';
import { seedLocalData } from '../local/seed';
import { testDeps } from './helpers';

describe('local sample data: which providers are switched on', () => {
  const original = process.env.SEED_CARRIERS_ON;
  afterEach(() => {
    if (original === undefined) delete process.env.SEED_CARRIERS_ON;
    else process.env.SEED_CARRIERS_ON = original;
  });
  const enabled = async () => {
    const { deps } = testDeps();
    await seedLocalData(deps);
    return (await deps.repos.config.get()).carriers.filter((c) => c.enabled).map((c) => c.code).sort();
  };

  it('has only India Post on by default', async () => {
    delete process.env.SEED_CARRIERS_ON;
    expect(await enabled()).toEqual(['INDIA_POST']);
  });
  it('switches on the providers named in SEED_CARRIERS_ON (the e2e run adds FedEx for Express)', async () => {
    process.env.SEED_CARRIERS_ON = 'INDIA_POST, fedex';
    expect(await enabled()).toEqual(['FEDEX', 'INDIA_POST']);
  });
});
