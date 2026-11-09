import { DestinationsText } from '@/components/site/DestinationsText';
import { JsonLd } from '@/components/JsonLd';
import { HamperHeroImage } from '@/components/marketing/HamperHeroImage';
import { HampersAvailability, SendAsGiftButton, WhenHampers } from '@/components/marketing/HampersAvailability';
import { HampersSection } from '@/components/marketing/HampersSection';
import { CheckList, CtaBand, Section } from '@/components/marketing/Sections';
import { messages, t } from '@/i18n';
import { env } from '@/lib/env';
import { catalogProducts } from '@/lib/catalog';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('nav.giftHampers'), description: t('gifts.pageIntro'), path: '/gift-hampers/' });

export default function GiftHampersPage() {
  const catalog = catalogProducts();
  return (
    <HampersAvailability catalog={catalog}>
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: t('gifts.pageTitle'), description: t('gifts.pageIntro'), url: `${env.siteUrl}/gift-hampers/` }} />
      <section className="bg-mist-100">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:py-20">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-accent-700">{t('nav.giftHampers')}</p>
            <h1 className="mt-4 font-display text-4xl font-semibold leading-tight text-charcoal-950 sm:text-5xl">{t('gifts.pageTitle')}</h1>
            <p className="mt-5 max-w-xl text-lg text-charcoal-700">{t('gifts.pageIntro')}</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-charcoal-900/10 bg-white p-5">
                <h2 className="font-bold">🇮🇳 {t('gifts.localTitle')}</h2>
                <p className="mt-2 text-sm text-charcoal-700"><WhenHampers ready={t('gifts.localText')} custom={t('gifts.localTextCustom')} /></p>
              </div>
              <div className="rounded-2xl border border-charcoal-900/10 bg-white p-5">
                <h2 className="font-bold">🌍 {t('gifts.intlTitle')}</h2>
                <p className="mt-2 text-sm text-charcoal-700"><DestinationsText template={t('gifts.intlText')} /></p>
              </div>
            </div>
            <SendAsGiftButton />
          </div>
          <figure className="mx-auto w-full max-w-md overflow-hidden rounded-3xl shadow-card">
            <HamperHeroImage />
          </figure>
        </div>
      </section>
      <Section title={t('gifts.stepsTitle')} tone="tint">
        <WhenHampers ready={<CheckList items={messages<string[]>('gifts.steps')} />} custom={<CheckList items={messages<string[]>('gifts.customSteps')} />} />
      </Section>
      <HampersSection catalog={catalog} />
      <CtaBand />
    </HampersAvailability>
  );
}
