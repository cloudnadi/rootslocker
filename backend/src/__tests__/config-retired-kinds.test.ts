import { describe, expect, it } from 'vitest';
import { DEFAULT_PLACE_RULES } from '@rootslocker/shared';
import { updateConfig } from '../services/config';
import { ADMIN, testDeps } from './helpers';

describe('configuration: retired GST kinds', () => {
  it('saves GST settings that still name DELAYED_COLLECTION, without it', async () => {
    const { deps } = testDeps('2026-12-16T00:00:00.000Z');
    const cfg = await deps.repos.config.get();
    const next = await updateConfig(deps, {
      expectedVersion: cfg.version,
      localPickupFeeInr: 20000,
      gst: { ...cfg.gst, sacByKind: { DELAYED_COLLECTION: '996729', STORAGE: '996729' }, placeRules: { abroad: { ...DEFAULT_PLACE_RULES.abroad, DELAYED_COLLECTION: 'SUPPLIER' } } },
    }, ADMIN);
    expect(next.localPickupFeeInr).toBe(20000);
    expect(next.gst.sacByKind).toEqual({ STORAGE: '996729' });
    expect(next.gst.placeRules?.abroad).toEqual(DEFAULT_PLACE_RULES.abroad);
  });
});
