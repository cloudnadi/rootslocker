import { Suspense } from 'react';
import { WelcomeOptOut } from '@/components/marketing/WelcomeOptOut';
import { SimplePage } from '@/components/marketing/Sections';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';

export const metadata = { title: t('marketingUnsubscribe.title'), robots: { index: false, follow: false } };

/** Where "Unsubscribe" in an offer email lands (/offers/unsubscribe/?u=…&t=…). The link is signed, so no sign-in is needed. */
export default function MarketingUnsubscribePage() {
  return (
    <SimplePage title={t('marketingUnsubscribe.title')} intro={t('marketingUnsubscribe.intro')}>
      <Suspense fallback={<Loading />}>
        <WelcomeOptOut path="/public/marketing/unsubscribe" confirm={t('marketingUnsubscribe.confirm')} done={t('marketingUnsubscribe.done')} />
      </Suspense>
    </SimplePage>
  );
}
