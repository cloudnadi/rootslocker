'use client';

import type { PaginatedResult, UserProfile } from '@rootslocker/shared';
import { useState } from 'react';
import { adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Input, StatusBadge } from '@/components/ui';

/** Step 1: find the customer by name, e-mail, phone number or locker ID, and pick one. */
export function CustomerPicker({ onPick }: { onPick: (c: UserProfile) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<UserProfile[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) { setError('Type at least 2 characters.'); return; }
    setBusy(true); setError(undefined);
    try {
      setResults((await adminApi<PaginatedResult<UserProfile>>(`/admin/customers?${new URLSearchParams({ q: q.trim() })}`)).items);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  return (
    <Card>
      <h2 className="mb-3 font-bold">1. Find the customer</h2>
      <form className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end" onSubmit={search} role="search">
        <div className="flex-1"><Input label="Search" placeholder="Name, email, phone or ROOTS-001234" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Button type="submit" loading={busy}>Search</Button>
      </form>
      {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
      {results && !results.length && (
        <p className="mt-4 text-sm text-charcoal-600" data-testid="no-customer">No customer found. This can only be done for existing accounts: ask the customer to register at the website first, then search again.</p>
      )}
      {!!results?.length && (
        <ul className="mt-4 divide-y divide-charcoal-900/10 rounded-lg border border-charcoal-900/10">
          {results.map((u) => (
            <li key={u.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{u.fullName} <StatusBadge entity="user" status={u.status} /></p>
                <p className="break-all text-charcoal-600">{u.email}{u.phone ? ` · ${u.phone}` : ''} · {u.lockerId ?? 'no locker'}</p>
              </div>
              <Button variant="secondary" disabled={u.status !== 'ACTIVE'} onClick={() => onPick(u)}>{u.status === 'ACTIVE' ? 'Select' : 'Account suspended'}</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
