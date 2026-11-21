import { LockerContent } from '@/components/site/LockerContent';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('lockerPage.title'), description: t('site.locker.metaDescription'), path: '/india-locker/' });

export default function IndiaLockerPage() {
  return <LockerContent />;
}
