'use client';

import { useState } from 'react';
import { effectiveVerdict, type HsClassification, type HsConfidence, type ItemShipCheck, type ShipCheckResult, type ShipVerdict } from '@rootslocker/shared';
import { Checkbox, Spinner } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { countryName, VerdictBadge } from './ShipCheckResult';

/** The category a customer chose for an item; the server recomputes the verdict on submit. */
export interface ChosenShipCheck {
  hsCode: string;
  category: string;
  confidence: HsConfidence;
  verdict: ShipVerdict;
}

type Classify = { status: 'OK'; classification: HsClassification; result: ShipCheckResult } | { status: 'NEED_PRODUCT_NAME' } | { status: 'UNAVAILABLE' };

/** The signed-in customer's destination, or null when the checker does not cover it. */
export function useShipCheckDestination() {
  return useApi<{ destination: string | null }>('/me/ship-check/destination').data?.destination ?? null;
}

/** "Can this ship to …?" for one item in a customer form. */
export function ItemShipCheckField({ context, destination, getProductText, value, onChange }: {
  context: 'shopping' | 'package';
  destination: string | null;
  getProductText: () => string;
  value?: ChosenShipCheck;
  onChange: (v?: ChosenShipCheck) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [classification, setClassification] = useState<HsClassification>();
  if (!destination) return null;

  async function check() {
    const text = getProductText().trim();
    if (!text) return setMessage(t('site.shipCheck.item.needName'));
    setBusy(true);
    setMessage(undefined);
    try {
      const out = await api<Classify>(`/me/ship-check/classify?context=${context}`, { body: { query: text } });
      if (out.status === 'OK') {
        setClassification(out.classification);
        onChange({ hsCode: out.classification.hsCode, category: out.classification.description, confidence: out.classification.confidence, verdict: out.result.verdict });
      } else {
        onChange(undefined);
        setMessage(out.status === 'NEED_PRODUCT_NAME' ? t('site.shipCheck.needProductName') : t('site.shipCheck.item.notChecked'));
      }
    } catch (err) {
      setMessage(err instanceof ApiError && err.status === 429 ? err.message : t('site.shipCheck.item.notChecked'));
    } finally {
      setBusy(false);
    }
  }

  async function pick(hsCode: string) {
    const option = classification && [classification, ...classification.alternatives].find((o) => o.hsCode === hsCode);
    if (!option) return;
    setBusy(true);
    try {
      const confidence = option.hsCode === classification!.hsCode ? classification!.confidence : 'medium';
      const { result } = await api<{ result: ShipCheckResult }>(`/me/ship-check/check?context=${context}`, { body: { hsCode, productLabel: getProductText().slice(0, 300), confidence: confidence === 'high' ? 'medium' : confidence } });
      onChange({ hsCode, category: option.description, confidence, verdict: result.verdict });
    } catch {
      setMessage(t('site.shipCheck.item.notChecked'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl bg-mist-100 p-3.5" data-testid="item-ship-check">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={check} disabled={busy} className="inline-flex items-center gap-2 rounded-full border border-navy-800/30 bg-white px-3.5 py-1.5 text-sm font-semibold text-navy-900 hover:border-navy-800/60 disabled:opacity-60">
          {busy && <Spinner small />}
          {busy ? t('site.shipCheck.item.checking') : value ? t('site.shipCheck.item.recheck') : t('site.shipCheck.item.check', { country: countryName(destination) })}
        </button>
        {value && <VerdictBadge verdict={value.verdict} />}
      </div>
      {value && (
        <div className="mt-2 text-sm text-charcoal-800">
          {classification && classification.alternatives.length > 0 ? (
            <label className="flex flex-wrap items-center gap-2">
              <span className="text-muted">{t('site.shipCheck.categoryTitle')}:</span>
              <select value={value.hsCode} disabled={busy} onChange={(e) => pick(e.target.value)} className="max-w-full rounded-lg border border-line bg-white px-2 py-1 text-sm">
                {[classification, ...classification.alternatives].map((o) => <option key={o.hsCode} value={o.hsCode}>{o.description} ({o.hsCode})</option>)}
              </select>
            </label>
          ) : (
            <p><span className="text-muted">{t('site.shipCheck.categoryTitle')}:</span> {value.category} ({value.hsCode})</p>
          )}
          <p className="mt-1 text-xs text-muted">{t(`site.shipCheck.verdictIntro.${value.verdict}`)} {t('site.shipCheck.disclaimer')}</p>
        </div>
      )}
      {message && <p className="mt-2 text-sm text-charcoal-800" role="status">{message}</p>}
    </div>
  );
}

/** Shown before submitting when an item is "not allowed": the customer must tick to continue. */
export function ProhibitedConfirm({ items, destination, checked, onChange }: { items: string[]; destination: string | null; checked: boolean; onChange: (v: boolean) => void }) {
  if (!items.length) return null;
  return (
    <div className="rounded-xl border-l-4 border-earth-clay bg-[#F6E1DA] px-4 py-3 text-sm text-charcoal-900" role="alert" data-testid="ship-check-confirm">
      <p className="font-semibold">{t('site.shipCheck.item.prohibitedTitle')}</p>
      <p className="mt-1">{t('site.shipCheck.item.prohibitedBody', { items: items.join(', '), country: destination ? countryName(destination) : '' })}</p>
      <div className="mt-3"><Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)} label={t('site.shipCheck.item.acknowledge')} /></div>
    </div>
  );
}

/** Read-only summary on request and package pages (customer and staff). */
export function SavedShipCheck({ check }: { check?: ItemShipCheck }) {
  if (!check) return <p className="text-sm text-muted">{t('site.shipCheck.item.notChecked')}</p>;
  const verdict = effectiveVerdict(check)!;
  return (
    <div className="text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <VerdictBadge verdict={verdict} />
        <span className="text-charcoal-800">{check.category} ({check.hsCode})</span>
      </div>
      <p className="mt-1 text-xs text-muted">{check.review ? t('site.shipCheck.item.reviewed') : t(`site.shipCheck.item.checkedBy.${check.source}`)}</p>
      {check.review?.note && <p className="mt-1 text-xs text-charcoal-800">{t('site.shipCheck.item.teamNote', { note: check.review.note })}</p>}
    </div>
  );
}

/** Items a 409 SHIP_CHECK_CONFIRM error reports, keyed by item index. */
export function flaggedFromError(err: unknown): Map<number, ChosenShipCheck> | undefined {
  if (!(err instanceof ApiError) || err.code !== 'SHIP_CHECK_CONFIRM') return undefined;
  const details = (err.details ?? []) as Array<{ path: string; shipCheck?: ChosenShipCheck }>;
  return new Map(details.flatMap((d) => (d.shipCheck ? [[Number(d.path.split('.')[1] ?? 0), d.shipCheck] as const] : [])));
}
