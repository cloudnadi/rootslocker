import Link from 'next/link';
import { Suspense } from 'react';
import { ShipChecker } from '@/components/ship-check/ShipChecker';
import { Eyebrow } from '@/components/site/Landing';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.shipCheck.metaTitle'), description: t('site.shipCheck.metaDescription'), path: '/can-i-ship-this/', absoluteTitle: true });

export default function CanIShipThisPage() {
  return (
    <div className="bg-mist-100">
      <section className="mx-auto max-w-3xl px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
        <Eyebrow>{t('site.shipCheck.eyebrow')}</Eyebrow>
        <h1 className="mt-4 font-display text-3xl font-bold leading-tight text-navy-900 sm:text-5xl">{t('site.shipCheck.title')}</h1>
        <p className="mt-4 text-base text-muted sm:text-lg">{t('site.shipCheck.intro')}</p>
      </section>
      <Suspense fallback={<Loading />}>
        <ShipChecker />
      </Suspense>
      <p className="mx-auto max-w-3xl px-4 pb-12 text-sm sm:px-6">
        <Link href="/prohibited-items/" className="font-semibold text-navy-800 underline underline-offset-2">{t('site.shipCheck.seeList')}</Link>
      </p>
    </div>
  );
}
