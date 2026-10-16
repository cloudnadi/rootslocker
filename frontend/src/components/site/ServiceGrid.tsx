'use client';

import Link from 'next/link';
import { SERVICE_KEYS, type ServiceAvailability, type ServiceKey } from '@rootslocker/shared';
import { Badge } from '@/components/ui';
import { messages, t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';
import { SiteSection } from './Landing';

const TONE: Record<ServiceAvailability, 'green' | 'gold' | 'neutral'> = { AVAILABLE: 'green', ENQUIRE: 'gold', COMING_SOON: 'neutral', DISABLED: 'neutral' };

const HREF: Record<ServiceKey, string> = {
  PERSONAL_SHOPPING: '/plans-pricing/#personal-shopper',
  PARCEL_FORWARDING: '/plans-pricing/#forwarding',
  CONSOLIDATION: '/shipping-calculator/',
  CONCIERGE: '/plans-pricing/#concierge',
  GIFTING: '/contact/',
};

const ICON: Record<ServiceKey, string> = {
  PERSONAL_SHOPPING: 'M6 8h12l-1 12H7L6 8zm3 0V6a3 3 0 0 1 6 0v2',
  PARCEL_FORWARDING: 'M3 12h13M12 7l5 5-5 5M19 5v14',
  CONSOLIDATION: 'M3 8l9-4 9 4-9 4-9-4zm0 0v8l9 4 9-4V8M12 12v8',
  CONCIERGE: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16l-4-4',
  GIFTING: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-4-6-3-5 0m5 0c2-4 6-3 5 0',
};

/** D. Our services — availability comes from configuration, so planned services are never shown as live. */
export function ServiceGrid() {
  const { config } = usePublicConfig();
  const visible = SERVICE_KEYS.filter((k) => config.serviceAvailability[k] !== 'DISABLED');
  return (
    <SiteSection id="services" title={t('site.home.servicesTitle')} intro={t('site.home.servicesIntro')}>
      <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {visible.map((key) => {
          const status = config.serviceAvailability[key];
          const points = messages<string[]>(`site.home.services.${key}.points`);
          return (
            <li key={key} className="flex flex-col rounded-3xl border border-line bg-white p-6 sm:p-7">
              <div className="flex items-start justify-between gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-forest-50 text-forest-800">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                    <path d={ICON[key]} />
                  </svg>
                </span>
                <Badge tone={TONE[status]}>{t(`site.status.${status}`)}</Badge>
              </div>
              <h3 className="mt-5 text-lg font-bold text-forest-900">{t(`site.home.services.${key}.title`)}</h3>
              <ul className="mt-3 flex-1 space-y-2 text-sm leading-relaxed text-muted">
                {points.map((p) => (
                  <li key={p} className="flex gap-2">
                    <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brass-500" />
                    {p}
                  </li>
                ))}
              </ul>
              {status !== 'DISABLED' && (
                <Link href={HREF[key]} className="mt-6 inline-flex items-center gap-1 text-sm font-bold text-forest-800 hover:underline">
                  {t(`site.home.serviceCta.${status}`)} <span aria-hidden="true">→</span>
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </SiteSection>
  );
}
