import { describe, expect, it } from 'vitest';
import { isInternationalPhone } from '../countries';

describe('phone numbers need their country code', () => {
  it('accepts +, then the country code and number, with spaces, hyphens and brackets', () => {
    for (const ok of ['+91 98470 12345', '+919847012345', '+81-90-1234-5678', '+1 (415) 555-0132', ' +44 20 7946 0958 ']) expect(isInternationalPhone(ok), ok).toBe(true);
  });
  it('rejects a number without the leading + and country code', () => {
    for (const bad of ['98470 12345', '09847012345', '0091 98470 12345', '91 98470 12345', '+', '+91', '+0 98470 12345', '+91 98470 12345 678901', 'call me', '']) expect(isInternationalPhone(bad), bad).toBe(false);
  });
});
