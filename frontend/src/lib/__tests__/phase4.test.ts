import { describe, expect, it } from 'vitest';
import { currencyForLocale, SWITCHER_CURRENCIES } from '@rootslocker/shared';
import { showWhatsApp } from '../../components/layout/WhatsAppButton';
import { isConfigured, whatsappHref } from '../site';

describe('currency from the browser locale', () => {
  it.each([
    ['en-GB', 'GBP'], ['en-US', 'USD'], ['ja-JP', 'JPY'], ['en-CA', 'CAD'], ['en-AU', 'AUD'], ['ar-AE', 'AED'],
    ['de-DE', 'EUR'], ['fr-FR', 'EUR'], ['en-IN', 'INR'], ['en', 'INR'], ['pt-BR', 'INR'],
  ])('%s → %s', (locale, code) => expect(currencyForLocale(locale)).toBe(code));
  it('only ever picks a currency the switcher offers', () => {
    for (const l of ['en-GB', 'de-DE', 'ja-JP', 'xx-ZZ']) expect(SWITCHER_CURRENCIES).toContain(currencyForLocale(l));
  });
  it('offers one shared currency list: the switcher, forms and sign-up all use it', () => expect([...SWITCHER_CURRENCIES].sort()).toEqual(['AED', 'AUD', 'CAD', 'EUR', 'GBP', 'INR', 'JPY', 'SGD', 'USD']));
});

describe('WhatsApp button', () => {
  it('is hidden on checkout and payment steps and the staff area, shown elsewhere', () => {
    for (const p of ['/account/payments/', '/account/quotations/view/', '/account/shipments/new/', '/admin/', '/login/', '/register/']) expect(showWhatsApp(p)).toBe(false);
    for (const p of ['/', '/plans-pricing/', '/about/', '/account/', '/account/locker/']) expect(showWhatsApp(p)).toBe(true);
  });
  it('builds a wa.me link with a prefilled message', () => {
    const href = whatsappHref('+91 73068 13737', 'Hi RootsLocker, a question');
    expect(href).toBe('https://wa.me/917994972262?text=Hi%20RootsLocker%2C%20a%20question');
  });
});

describe('placeholder company details', () => {
  it('never treats the default placeholder as a real address', () => {
    expect(isConfigured('ADDRESS TO BE CONFIGURED')).toBe(false);
    expect(isConfigured('')).toBe(false);
    expect(isConfigured('12 Example Road, Kochi, Kerala 682001')).toBe(true);
  });
});
