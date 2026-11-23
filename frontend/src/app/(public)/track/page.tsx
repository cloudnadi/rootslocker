import { Suspense } from 'react';
import { TrackShipment } from '@/components/marketing/TrackShipment';
import { SimplePage } from '@/components/marketing/Sections';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.track.title'), description: t('site.track.intro'), path: '/track/' });

export default function TrackPage() {
  return (
    <SimplePage title={t('site.track.title')} intro={t('site.track.intro')}>
      <Suspense fallback={<Loading />}>
        <TrackShipment />
      </Suspense>
    </SimplePage>
  );
}
