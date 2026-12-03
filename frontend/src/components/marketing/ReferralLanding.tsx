'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { Alert, Button } from '@/components/ui';
import { t } from '@/i18n';
import { rememberReferral } from '@/lib/referral';

const PATTERN = /^[A-Z]{2,8}-[A-Z2-9]{3}$/;

/** Remembers the code from the link and offers sign-up; the code is applied when the friend first signs in. */
export function ReferralLanding() {
  const raw = (useSearchParams().get('c') ?? '').trim().toUpperCase();
  const valid = PATTERN.test(raw);
  useEffect(() => {
    if (valid) rememberReferral(raw);
  }, [raw, valid]);

  if (!valid) return <Alert tone="warning">{t('referral.landingInvalid')}</Alert>;
  return (
    <div className="space-y-4" data-testid="referral-landing">
      <p className="text-lg">{t('referral.landingCode', { code: raw })}</p>
      <p className="text-sm text-charcoal-700">{t('referral.landingSaved')}</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/register/"><Button>{t('referral.landingSignUp')}</Button></Link>
        <Link href="/how-it-works/"><Button variant="secondary">{t('nav.howItWorks')}</Button></Link>
      </div>
    </div>
  );
}
