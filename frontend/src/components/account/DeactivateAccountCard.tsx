'use client';

import type { OpenAccountItem } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, Input, StatusBadge, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, clearApiCache, useApi } from '@/lib/api';
import { authClient } from '@/lib/auth/client';
import { inr } from '@/lib/format';

interface Check { openItems: OpenAccountItem[]; creditInr?: number }

const LINK: Record<OpenAccountItem['kind'], (id: string) => string> = {
  SHIPMENT: (id) => `/account/shipments/view/?id=${id}`,
  PACKAGE: (id) => `/account/locker/item/?id=${id}`,
  ORDER: () => '/account/payments/',
  SHOPPING_REQUEST: (id) => `/account/shopping-requests/view/?id=${id}`,
  GIFT_ORDER: (id) => `/account/gifts/view/?id=${id}`,
};

const ENTITY: Record<OpenAccountItem['kind'], string> = {
  SHIPMENT: 'shipment', PACKAGE: 'lockerItem', ORDER: 'order', SHOPPING_REQUEST: 'shopping', GIFT_ORDER: 'gift',
};

/**
 * Profile → Deactivate account. Lists anything still in progress (which blocks it), then asks the customer to type
 * DEACTIVATE. On success the browser is signed out and the sign-in page explains the account is deactivated.
 */
export function DeactivateAccountCard() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const check = useApi<Check>(open ? '/me/deactivation' : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const blocked = !!check.data?.openItems.length;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      await api('/me/deactivate', { body: { confirm: String(f.get('confirm') ?? '').trim().toUpperCase(), reason: String(f.get('reason') ?? '') || undefined } });
      clearApiCache();
      await authClient('customer').signOut().catch(() => undefined);
      router.replace('/login/?deactivated=1');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
      if (err instanceof ApiError && err.code === 'ACCOUNT_HAS_OPEN_ITEMS') void check.reload();
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-2 text-lg font-bold">{t('profile.deactivate.title')}</h2>
      <p className="text-sm text-charcoal-700">{t('profile.deactivate.intro')}</p>
      {!open ? (
        <div className="mt-4"><Button variant="secondary" onClick={() => setOpen(true)}>{t('profile.deactivate.start')}</Button></div>
      ) : check.loading || !check.data ? (
        check.error ? <div className="mt-4"><Alert tone="error">{check.error.message}</Alert></div> : null
      ) : (
        <div className="mt-4 space-y-4" data-testid="deactivate-account">
          {check.data.creditInr ? <Alert tone="info">{t('profile.deactivate.credit', { amount: inr(check.data.creditInr) })}</Alert> : null}
          {blocked ? (
            <Alert tone="warning" title={t('profile.deactivate.openTitle')}>
              <p>{t('profile.deactivate.openIntro')}</p>
              <ul className="mt-2 space-y-1">
                {check.data.openItems.map((i) => (
                  <li key={`${i.kind}-${i.id}`} className="flex flex-wrap items-center gap-2">
                    <Link className="font-semibold underline" href={LINK[i.kind](i.id)}>{i.label}</Link>
                    <StatusBadge entity={ENTITY[i.kind]!} status={i.status} />
                  </li>
                ))}
              </ul>
            </Alert>
          ) : (
            <form className="space-y-4" onSubmit={submit}>
              <Textarea name="reason" label={t('profile.deactivate.reason')} optional maxLength={500} rows={2} />
              <Input name="confirm" label={t('profile.deactivate.confirmLabel')} autoComplete="off" required pattern="[Dd][Ee][Aa][Cc][Tt][Ii][Vv][Aa][Tt][Ee]" />
              {error && <Alert tone="error">{error}</Alert>}
              <div className="flex flex-wrap gap-3">
                <Button type="submit" variant="danger" loading={busy}>{t('profile.deactivate.submit')}</Button>
                <Button type="button" variant="secondary" onClick={() => { setOpen(false); setError(undefined); }}>{t('profile.deactivate.cancel')}</Button>
              </div>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}
