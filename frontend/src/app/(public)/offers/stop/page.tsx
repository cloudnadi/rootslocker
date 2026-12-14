import { Suspense } from 'react';
import { WelcomeOptOut } from '@/components/marketing/WelcomeOptOut';
import { SimplePage } from '@/components/marketing/Sections';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';

export const metadata = { title: t('welcomeOptOut.title'), robots: { index: false, follow: false } };

/** Where "Stop welcome offer emails" lands (/offers/stop/?u=…&t=…). The link is signed, so no sign-in is needed. */
export default function WelcomeOptOutPage() {
  return (
    <SimplePage title={t('welcomeOptOut.title')} intro={t('welcomeOptOut.intro')}>
      <Suspense fallback={<Loading />}>
        <WelcomeOptOut />
      </Suspense>
    </SimplePage>
  );
}
