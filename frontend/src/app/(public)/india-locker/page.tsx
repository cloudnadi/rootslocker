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
        <div className="mt-10">
          <LinkButton href="/account/locker/" className="px-7 py-3">{t('lockerPage.cta')}</LinkButton>
        </div>
      </SimplePage>
      <CtaBand />
    </>
  );
}
