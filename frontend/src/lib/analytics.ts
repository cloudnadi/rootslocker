import { siteConfig } from './site';

type EventName = 'quote_cta_click' | 'locker_cta_click' | 'calculator_estimate' | 'quote_request_submitted' | 'quote_request_failed' | 'ship_check_result' | 'ship_check_whatsapp';

/**
 * Privacy-conscious analytics hook. Disabled unless NEXT_PUBLIC_ANALYTICS_ENABLED=true AND a
 * provider has registered `window.rlAnalytics`. Only event names and non-personal properties
 * (destination, service, estimate type) may be sent — never names, emails, phones or notes.
 */
export function track(event: EventName, props: Record<string, string | number | boolean> = {}) {
  if (!siteConfig.analyticsEnabled || typeof window === 'undefined') return;
  const sink = (window as unknown as { rlAnalytics?: (e: string, p: Record<string, unknown>) => void }).rlAnalytics;
  try {
    sink?.(event, props);
  } catch {
    // Analytics must never break the page.
  }
}

/**
 * Google tag event: `gtag('event', 'conversion_event_signup', {})`. The GTM loader (GoogleTagManager.tsx) keeps `gtag`
 * private, so this pushes to `dataLayer` the same way gtag.js does (an `arguments` object). No-op without GTM and on the
 * server. Carries no personal data.
 */
export function trackSignupConversion() {
  if (typeof window === 'undefined') return;
  try {
    const w = window as unknown as { dataLayer?: unknown[] };
    w.dataLayer = w.dataLayer || [];
    (function gtag(..._args: unknown[]) {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer!.push(arguments);
    })('event', 'conversion_event_signup', {});
  } catch {
    // Analytics must never break the page.
  }
  trackOpenAiLead();
}

/**
 * OpenAI (ChatGPT ads) Pixel conversion: `oaiq("measure", "lead_created", { type: "customer_action" })`, sent with the
 * Google sign-up conversion. `oaiq` exists only where the Pixel loader ran (production builds with a pixel id, not on
 * /admin/); it queues the call until the SDK loads and drops it when consent was denied. Carries no personal data.
 */
export function trackOpenAiLead() {
  if (typeof window === 'undefined') return;
  try {
    const oaiq = (window as unknown as { oaiq?: (...args: unknown[]) => void }).oaiq;
    oaiq?.('measure', 'lead_created', { type: 'customer_action' });
  } catch {
    // Analytics must never break the page.
  }
}
