import { env } from '@/lib/env';

/**
 * EEA (EU + Iceland, Liechtenstein, Norway), the UK and Switzerland: analytics cookies need consent there, and the site
 * has no consent banner yet, so Google Analytics runs without cookies for these visitors (Consent Mode "denied": Google
 * receives cookieless pings and models the numbers). Everywhere else analytics cookies are allowed; ad cookies never are.
 */
export const CONSENT_REQUIRED_REGIONS = [
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO', 'GB', 'CH',
];

export const isGtmId = (id: string) => /^GTM-[A-Z0-9]{4,12}$/.test(id);

/**
 * Google Tag Manager's standard loader as one inline script (its hash goes into each page's CSP, see csp-lib.mjs):
 * Consent Mode defaults first, then the `gtm.js` start event that "All Pages" triggers fire on, then the container.
 * Skipped on /admin/ (staff pages) and in builds without NEXT_PUBLIC_GTM_ID (local, test, and staging by default).
 */
export function gtmLoader(id: string) {
  if (!isGtmId(id)) throw new Error(`Not a Google Tag Manager container id: ${id}`);
  return [
    '(function(w,d,id){',
    "if(w.location.pathname.indexOf('/admin')===0)return;",
    'w.dataLayer=w.dataLayer||[];',
    'function gtag(){w.dataLayer.push(arguments);}',
    "gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'granted'});",
    `gtag('consent','default',{analytics_storage:'denied',region:${JSON.stringify(CONSENT_REQUIRED_REGIONS)}});`,
    "w.dataLayer.push({'gtm.start':new Date().getTime(),event:'gtm.js'});",
    "var s=d.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtm.js?id='+encodeURIComponent(id);",
    'd.head.appendChild(s);',
    `})(window,document,${JSON.stringify(id)});`,
  ].join('');
}

export function GoogleTagManager() {
  if (!env.gtmId) return null;
  return <script id="gtm-loader" dangerouslySetInnerHTML={{ __html: gtmLoader(env.gtmId) }} />;
}
