import Link from 'next/link';
import { Suspense } from 'react';
import { Eyebrow } from '@/components/site/Landing';
import { CalculatorSkeleton } from '@/components/site/shipping/CalculatorSkeleton';
import { ShippingCalculator } from '@/components/site/shipping/ShippingCalculator';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.calc.metaTitle'), description: t('site.calc.metaDescription'), path: '/shipping-calculator/', absoluteTitle: true });

export default function ShippingCalculatorPage() {
  return (
    <div className="bg-mist-100">
      <section className="mx-auto max-w-7xl px-4 pb-10 pt-12 sm:px-6 lg:pb-14 lg:pt-16">
        <Eyebrow>{t('site.nav.calculator')}</Eyebrow>
        <h1 className="mt-4 max-w-3xl font-display text-4xl font-semibold leading-tight text-navy-900 sm:text-5xl">{t('site.calc.title')}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted">{t('site.calc.intro')}</p>
        <p className="mt-5 inline-flex max-w-2xl rounded-2xl border border-accent-500 bg-accent-100 px-4 py-3 text-sm font-semibold text-charcoal-900" role="note">
          {t('site.calc.estimateNote')}
        </p>
        <p className="mt-4 text-sm text-muted">
          {t('site.calc.shipCheckPrompt')}{' '}
          <Link href="/can-i-ship-this/" className="font-semibold text-navy-800 underline">{t('site.nav.shipCheck')}</Link>
        </p>
      </section>
      <Suspense fallback={<CalculatorSkeleton />}>
        <ShippingCalculator />
      </Suspense>
    </div>
  );
}
