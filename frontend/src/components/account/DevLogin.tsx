'use client';

/**
 * LOCAL DEVELOPMENT ONLY: pick a seeded persona (customer or admin role). Renders nothing
 * useful unless NEXT_PUBLIC_AUTH_MODE=local-dev, and the API rejects these tokens elsewhere.
 */
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Badge, Card } from '@/components/ui';
import { t } from '@/i18n';
import { authClient } from '@/lib/auth/client';
import { LocalDevAuthClient, makeLocalSession } from '@/lib/auth/local-dev';
import { env, isLocalDevAuth } from '@/lib/env';

interface Persona { sub: string; email: string; name: string; groups: string[]; kind: 'customer' | 'admin' }

export function DevLogin() {
  const router = useRouter();
  const realmFilter = useSearchParams().get('realm');
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!isLocalDevAuth) return;
    fetch(`${env.apiUrl}/__local/personas`).then((r) => r.json()).then(setPersonas).catch(() => setError('Local API is not running (npm run dev:api).'));
  }, []);

  if (!isLocalDevAuth) return <Alert tone="error">Not available.</Alert>;

  return (
    <Card>
      <h1 className="font-display text-3xl font-semibold">{t('auth.devLogin')}</h1>
      <div className="mt-4"><Alert tone="warning">{t('common.localModeBanner')}</Alert></div>
      {error && <div className="mt-4"><Alert tone="error">{error}</Alert></div>}
      <ul className="mt-6 space-y-2">
        {personas
          .filter((p) => !realmFilter || p.kind === realmFilter)
          .map((p) => (
            <li key={p.sub}>
              <button
                className="flex w-full items-center justify-between rounded-xl border border-charcoal-900/10 bg-white px-4 py-3 text-left hover:border-accent-500"
                onClick={() => {
                  const client = authClient(p.kind) as LocalDevAuthClient;
                  client.saveSession(makeLocalSession(p.kind, { sub: p.sub, email: p.email, name: p.name, groups: p.groups }));
                  router.replace(p.kind === 'admin' ? '/admin/' : '/account/');
                }}
              >
                <span>
                  <span className="block font-semibold">{p.name}</span>
                  <span className="text-xs text-charcoal-600">{p.email}</span>
                </span>
                <Badge tone={p.kind === 'admin' ? 'accent' : 'neutral'}>{p.groups[0] ?? 'CUSTOMER'}</Badge>
              </button>
            </li>
          ))}
      </ul>
    </Card>
  );
}
