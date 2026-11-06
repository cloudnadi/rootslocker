'use client';

import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';
import { contactHref, isConfigured } from '@/lib/site';
import { SiteSection } from './Landing';

/** Hub photos are placeholders until real images are supplied [CONFIRM images]. */
const HUB_PHOTO_SLOTS = 3;

export function AboutContent() {
  const { config } = usePublicConfig();
  const { legalName, registeredAddress } = config.business;
  return (
    <>
      <section className="bg-mist-100">
        <div className="mx-auto max-w-7xl px-4 pb-14 pt-14 sm:px-6 lg:pb-20 lg:pt-20">
          <h1 className="max-w-3xl font-display text-4xl font-semibold leading-tight text-navy-900 sm:text-5xl">{t('site.about.title')}</h1>
          <p className="mt-5 max-w-2xl text-lg text-muted">{t('site.about.intro')}</p>
        </div>
      </section>

      <SiteSection id="who" title={t('site.about.companyTitle')} tone="tint">
        <div className="max-w-3xl space-y-3 text-charcoal-800">
          <p>{t('site.about.companyText', { legalName })}</p>
          {isConfigured(registeredAddress) && (
            <p>
              <span className="font-semibold">{t('site.about.addressLabel')}: </span>
              <span data-testid="registered-address">{registeredAddress}</span>
            </p>
          )}
          <p><LinkButton href={contactHref()} variant="secondary">{t('site.about.contactCta')}</LinkButton></p>
        </div>
      </SiteSection>

      <SiteSection id="what-we-do" title={t('site.about.doTitle')}>
        <ul className="max-w-3xl space-y-3">
          {messages<string[]>('site.about.doItems').map((i) => (
            <li key={i} className="flex gap-3 text-charcoal-800">
              <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-navy-800 text-[10px] text-accent-400" aria-hidden="true">✓</span>
              {i}
            </li>
          ))}
        </ul>
      </SiteSection>

      <SiteSection id="hub" title={t('site.about.hubTitle')} intro={t('site.about.hubIntro')} tone="tint">
        <ul className="grid gap-5 sm:grid-cols-3">
          {Array.from({ length: HUB_PHOTO_SLOTS }, (_, i) => (
            <li key={i}>
              <figure data-testid="hub-photo-placeholder" className="flex aspect-[4/3] items-center justify-center rounded-3xl border border-dashed border-accent-500 bg-mist-50 p-6 text-center text-sm text-muted">
                <figcaption>{t('site.about.photoSoon')}</figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </SiteSection>
    </>
  );
}
