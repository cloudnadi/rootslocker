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
