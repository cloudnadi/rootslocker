import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { CONSENT_REQUIRED_REGIONS, gtmLoader, isGtmId } from '@/components/layout/GoogleTagManager';
import { policyFor } from '../../../scripts/csp-lib.mjs';

/** Runs the loader in a bare window at `path` and returns what it did. */
function run(path: string, id = 'GTM-T3N5Z7PN') {
  const appended: { async?: boolean; src?: string }[] = [];
  const window: Record<string, unknown> = { location: { pathname: path } };
  const document = { createElement: () => ({}), head: { appendChild: (s: { async?: boolean; src?: string }) => appended.push(s) } };
  runInNewContext(gtmLoader(id), { window, document, Date });
  // gtag() pushes its `arguments` object; event pushes are plain objects.
  const isArgs = (e: unknown) => !!e && typeof e === 'object' && 'length' in e;
  const dataLayer = ((window.dataLayer as unknown[] | undefined) ?? []).map((e) => (isArgs(e) ? Array.from(e as ArrayLike<unknown>) : e));
  return { dataLayer, appended };
}

describe('Google Tag Manager loader', () => {
  it('sets consent defaults, then starts GTM (gtm.js event) and loads the container', () => {
    const { dataLayer, appended } = run('/shipping-calculator/');
    expect(dataLayer[0]).toEqual(['consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' }]);
    expect(dataLayer[1]).toEqual(['consent', 'default', { analytics_storage: 'denied', region: CONSENT_REQUIRED_REGIONS }]);
    expect(dataLayer[2]).toMatchObject({ event: 'gtm.js', 'gtm.start': expect.any(Number) });
    expect(appended).toEqual([{ async: true, src: 'https://www.googletagmanager.com/gtm.js?id=GTM-T3N5Z7PN' }]);
  });

  it('does nothing on staff (/admin/) pages', () => {
    expect(run('/admin/payments/')).toEqual({ dataLayer: [], appended: [] });
  });

  it('asks for consent in the EEA, the UK and Switzerland, and never allows ad cookies', () => {
    for (const c of ['DE', 'FR', 'IE', 'NO', 'GB', 'CH']) expect(CONSENT_REQUIRED_REGIONS).toContain(c);
    for (const c of ['IN', 'JP', 'US', 'AE', 'AU']) expect(CONSENT_REQUIRED_REGIONS).not.toContain(c);
    expect(gtmLoader('GTM-T3N5Z7PN')).not.toMatch(/ad_storage:'granted'/);
  });

  it('accepts only a GTM container id, so nothing else can be injected into the script', () => {
    expect(isGtmId('GTM-T3N5Z7PN')).toBe(true);
    for (const bad of ['', 'G-ABC123', "GTM-X');alert(1);//", 'gtm-t3n5z7pn']) {
      expect(isGtmId(bad)).toBe(false);
      expect(() => gtmLoader(bad)).toThrow();
    }
  });

  it("is an inline script the page's CSP lists by hash, and Google's host is allowed in the header", () => {
    const html = `<html><head></head><body><script id="gtm-loader">${gtmLoader('GTM-T3N5Z7PN')}</script></body></html>`;
    expect(policyFor(html)).toContain('https://www.googletagmanager.com');
    expect(policyFor(html)).toMatch(/'sha256-[A-Za-z0-9+/=]+'/);
    const tf = readFileSync(resolve(__dirname, '../../../../infrastructure/modules/cdn/main.tf'), 'utf8');
    const connect = /"connect-src ([^"]+)"/.exec(tf)?.[1] ?? '';
    expect(connect).toContain('https://*.google-analytics.com');
    expect(connect).toContain('https://*.analytics.google.com');
    expect(/"img-src ([^"]+)"/.exec(tf)?.[1]).toContain('https://*.google-analytics.com');
  });
});
