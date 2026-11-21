'use client';

import { t } from '@/i18n';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';

/** Intro of the personal-shopper request page: a signed-in customer is told which account it is sent from. */
export function RequestIntro() {
  const { state, lockerId } = useCustomerSession();
  return <>{state === 'in' ? (lockerId ? t('site.request.introSignedIn', { locker: lockerId }) : t('site.request.introSignedInNoId')) : t('site.request.intro')}</>;
}
