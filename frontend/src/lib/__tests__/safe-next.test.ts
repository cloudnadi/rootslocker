import { describe, expect, it } from 'vitest';
import { safeNext } from '../safe-next';

describe('BUG-019: the post-login redirect never leaves the site', () => {
  it('keeps paths on this site, with their query and hash', () => {
    expect(safeNext('/account/shipments/', '/account/')).toBe('/account/shipments/');
    expect(safeNext('/personal-shopper/request/?step=2#items', '/account/')).toBe('/personal-shopper/request/?step=2#items');
  });

  it.each([
    null, '', 'https://evil.example/', 'evil.example', '//evil.example', '/\\evil.example', '/\\/evil.example',
    '/\t/evil.example', '/\n/evil.example', 'javascript:alert(1)', '/\u0000evil',
  ])('refuses %j', (next) => {
    expect(safeNext(next as string | null, '/account/')).toBe('/account/');
  });
});
