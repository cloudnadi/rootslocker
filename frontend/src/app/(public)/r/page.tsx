import { Suspense } from 'react';
import { ReferralLanding } from '@/components/marketing/ReferralLanding';
import { SimplePage } from '@/components/marketing/Sections';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('referral.landingTitle'), description: t('referral.landingIntro'), path: '/r/' });

/** Where a referral link lands (/r/?c=PRIYA-7K2): remembers the code and sends the friend to sign up. */
export default function ReferralPage() {
  return (
    <SimplePage title={t('referral.landingTitle')} intro={t('referral.landingIntro')}>
      <Suspense fallback={<Loading />}>
        <ReferralLanding />
      </Suspense>
    </SimplePage>
  );
}
