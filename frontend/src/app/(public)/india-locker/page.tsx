import Link from 'next/link';
import { CheckList, CtaBand, SimplePage } from '@/components/marketing/Sections';
import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('lockerPage.title'), description: t('lockerPage.intro'), path: '/india-locker/' });

export default function IndiaLockerPage() {
  return (
    <>
      <SimplePage title={t('lockerPage.title')} intro={t('lockerPage.intro')}>
        <CheckList items={messages<string[]>('lockerPage.points')} />
        <section id="storage" className="mt-10 scroll-mt-24">
          <h2 className="font-display text-2xl font-semibold text-charcoal-950">{t('lockerPage.storageTitle')}</h2>
          <p className="mt-2 text-charcoal-800">{t('lockerPage.storageText')}</p>
        </section>
        <section id="consolidation" className="mt-10 scroll-mt-24">
          <h2 className="font-display text-2xl font-semibold text-charcoal-950">{t('lockerPage.consolidationTitle')}</h2>
          <p className="mt-2 text-charcoal-800">{t('lockerPage.consolidationText')}</p>
          <p className="mt-3"><Link href="/shipping-calculator/" className="font-semibold text-navy-800 underline underline-offset-2">{t('lockerPage.consolidationLink')}</Link></p>
        </section>
        <div className="mt-10">
          <LinkButton href="/register/" className="px-7 py-3">{t('lockerPage.cta')}</LinkButton>
        </div>
      </SimplePage>
      <CtaBand />
    </>
  );
}
