'use client';

import { LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';

/** "Get my free India address": for visitors only, it has no purpose for someone who is already signed in. */
export function CtaBandClient() {
  const { state } = useCustomerSession();
  if (state === 'in') return null;
  return (
    <section className="bg-accent-100">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center">
        <h2 className="max-w-2xl font-display text-2xl font-semibold text-charcoal-950 sm:text-3xl">{t('home.closingTitle')}</h2>
        <LinkButton href="/register/" className="px-7 py-3 text-base">{t('home.closingCta')}</LinkButton>
      </div>
    </section>
  );
}
