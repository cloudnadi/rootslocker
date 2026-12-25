'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button } from '@/components/ui';
import { t } from '@/i18n';
import { api } from '@/lib/api';

/**
 * Asks before stopping (a link scanner opening the page must not unsubscribe the customer), then calls the API with
 * the signed customer id and token from the link. The welcome offer by default; offer emails pass their own endpoint and copy.
 */
export function WelcomeOptOut({ path = '/public/welcome-offer/opt-out', confirm = t('welcomeOptOut.confirm'), done = t('welcomeOptOut.done') }: { path?: string; confirm?: string; done?: string }) {
  const params = useSearchParams();
  const u = params.get('u') ?? '';
  const token = params.get('t') ?? '';
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');

  if (!u || !token) return <Alert tone="warning">{t('welcomeOptOut.invalid')}</Alert>;
  if (state === 'done') return <Alert tone="success">{done}</Alert>;

  async function stop() {
    setState('busy');
    try {
      await api(path, { realm: 'public', body: { u, t: token } });
      setState('done');
    } catch {
      setState('error');
    }
  }

  return (
    <div className="space-y-4" data-testid="welcome-opt-out">
      {state === 'error' && <Alert tone="error">{t('welcomeOptOut.invalid')}</Alert>}
      <Button onClick={stop} loading={state === 'busy'}>{confirm}</Button>
      <p className="text-sm text-charcoal-700">{t('welcomeOptOut.other')}</p>
    </div>
  );
}
