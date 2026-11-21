import { GuestRequestForm } from '@/components/marketing/GuestRequestForm';
import { RequestIntro } from '@/components/marketing/RequestIntro';
import { Eyebrow } from '@/components/site/Landing';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.request.metaTitle'), description: t('site.request.metaDescription'), path: '/personal-shopper/request/' });

export default function PersonalShopperRequestPage() {
  return (
    <>
      <section className="bg-mist-100">
        <div className="mx-auto max-w-4xl px-4 pb-8 pt-12 sm:px-6 lg:pt-16">
          <Eyebrow>{t('site.shopper.eyebrow')}</Eyebrow>
          <h1 className="mt-4 font-display text-4xl font-semibold leading-tight text-navy-900 sm:text-5xl">{t('site.request.title')}</h1>
          <p className="mt-4 max-w-2xl text-lg text-muted"><RequestIntro /></p>
        </div>
      </section>
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <GuestRequestForm />
      </div>
    </>
  );
}
