'use client';

import { useState } from 'react';
import { SHIP_STATUSES, type ItemShipCheck } from '@rootslocker/shared';
import { SavedShipCheck } from '@/components/ship-check/ItemShipCheck';
import { Alert, Button, Input, Select } from '@/components/ui';
import { t } from '@/i18n';
import { adminApi, errorText } from './common';

/**
 * "Can I ship this?" on an item for the team: the saved result, re-run the check, confirm it or
 * override it with a note. `base` is the item's …/ship-check endpoint.
 */
export function AdminShipCheck({ check, base, canEdit, onDone }: { check?: ItemShipCheck; base: string; canEdit: boolean; onDone: () => void }) {
  const [overriding, setOverriding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function run(path: string, body?: unknown) {
    setBusy(true);
    setError(undefined);
    try {
      await adminApi(path, { body: body ?? {} });
      setOverriding(false);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl bg-mist-100 p-3.5" data-testid="admin-ship-check">
      <p className="mb-2 text-xs font-bold uppercase tracking-widest text-muted">{t('admin.shipCheck.itemTitle')}</p>
      <SavedShipCheck check={check} />
      {check?.review && <p className="mt-1 text-xs text-muted">{t('admin.shipCheck.reviewedBy', { by: check.review.by, status: check.review.status.toLowerCase() })}</p>}
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" loading={busy} onClick={() => run(base)}>{check ? t('admin.shipCheck.rerun') : t('admin.shipCheck.run')}</Button>
          {check && <Button type="button" variant="secondary" disabled={busy} onClick={() => run(`${base}/review`, { status: 'CONFIRMED' })}>{t('admin.shipCheck.confirm')}</Button>}
          {check && <Button type="button" variant="ghost" disabled={busy} onClick={() => setOverriding((v) => !v)}>{t('admin.shipCheck.override')}</Button>}
        </div>
      )}
      {overriding && (
        <form className="mt-3 grid gap-2 sm:grid-cols-[auto_1fr_auto] sm:items-end" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(`${base}/review`, { status: 'OVERRIDDEN', result: f.get('result'), note: f.get('note'), noteForCustomer: f.get('noteForCustomer') === 'on' });
        }}>
          <Select name="result" label={t('admin.shipCheck.correctResult')} defaultValue={check?.status}>
            {SHIP_STATUSES.map((v) => <option key={v} value={v}>{t(`site.shipCheck.status.${v}`)}</option>)}
          </Select>
          <Input name="note" label={t('admin.shipCheck.note')} required maxLength={500} placeholder={t('admin.shipCheck.notePlaceholder')} />
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="noteForCustomer" className="h-4 w-4" /> {t('admin.visibleToCustomer')}</label>
          <Button type="submit" loading={busy}>{t('admin.shipCheck.saveOverride')}</Button>
        </form>
      )}
      {error && <div className="mt-2"><Alert tone="error">{error}</Alert></div>}
    </div>
  );
}
