'use client';

import Link from 'next/link';
import { Alert } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';

interface LockerResponse { address: { lockerId: string; recipient: string; line1: string; line2?: string; city: string; state: string; pin: string; country: string; phone?: string } }

/** Personal shopping is delivered to the customer's RootsLocker address, never to their home or billing address. */
export function LockerAddressNote() {
  const locker = useApi<LockerResponse>('/me/locker');
  const a = locker.data?.address;
  if (!a) return null;
  return (
    <Alert title={t('locker.address')}>
      <p data-testid="shopping-locker-address">{[a.recipient, a.line1, a.line2, `${a.city}, ${a.state} ${a.pin}`, a.country].filter(Boolean).join(', ')}</p>
      <p className="mt-1 text-sm">{t('locker.personalShoppingNote')} <Link href="/account/locker/" className="font-semibold underline">{t('locker.title')}</Link></p>
    </Alert>
  );
}
