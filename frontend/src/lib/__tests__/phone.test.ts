import { describe, expect, it } from 'vitest';
import { isInternationalPhone } from '@rootslocker/shared';
import { PHONE_INPUT } from '@/lib/phone';

describe('the phone input pattern', () => {
  // Browsers compile the pattern attribute as ^(?:pattern)$ with the "v" flag (an invalid pattern is silently ignored).
  const re = new RegExp(`^(?:${PHONE_INPUT.pattern})$`, 'v');
  it('is valid in the browser\'s regex mode', () => expect(() => re).not.toThrow());
  it('agrees with the server rule', () => {
    for (const v of ['+91 98470 12345', '+81-90-1234-5678', '+1 (415) 555-0132', '98470 12345', '09847012345', '+91', 'call me']) {
      expect(re.test(v) && isInternationalPhone(v), v).toBe(isInternationalPhone(v));
    }
    expect(re.test('98470 12345')).toBe(false);
    expect(re.test('+91 98470 12345')).toBe(true);
  });
});
