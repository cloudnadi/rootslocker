import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, type PlatformConfig } from '@rootslocker/shared';
import { lockerAddress } from '../services/locker';

const config: PlatformConfig = {
  ...DEFAULT_CONFIG,
  business: { ...DEFAULT_CONFIG.business, legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED' },
  warehouse: { ...DEFAULT_CONFIG.warehouse, line1: '20/164 Kadalundi', city: 'Kozhikode', state: 'Kerala', pin: '673302', country: 'India', phone: '+91 98476 61029' },
};

describe('locker address', () => {
  it('puts the locker ID after the name and the company name on address line 1', () => {
    const a = lockerAddress(config, 'Prajilal KP', 'ROOTS-001001');
    expect(a.recipient).toBe('Prajilal KP (ROOTS-001001)');
    expect(a.line1).toBe('ROOTSLOCKER GLOBAL PRIVATE LIMITED, 20/164 Kadalundi');
    expect(a.line1).not.toContain('ROOTS-001001');
    expect([a.city, a.state, a.pin, a.country, a.phone]).toEqual(['Kozhikode', 'Kerala', '673302', 'India', '+91 98476 61029']);
  });

  it('leaves the hub address alone when no company name is configured', () => {
    const a = lockerAddress({ ...config, business: { ...config.business, legalName: ' ' } }, 'Asha', 'ROOTS-000002');
    expect(a.line1).toBe('20/164 Kadalundi');
  });
});
