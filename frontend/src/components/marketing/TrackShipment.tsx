'use client';

import type { ShipmentStatus, TrackingEvent } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ShipmentTimeline } from '@/components/account/ShipmentTimeline';
import { Alert, Button, Card, Checkbox, DefinitionList, Input, shipmentStatusLabel } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';

interface TrackResult {
  shipmentNumber: string;
  status: ShipmentStatus;
  itemCount: number;
  destinationCountryName: string;
  carrierName?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  estimatedDeliveryDays?: { min: number; max: number };
  events: TrackingEvent[];
}

/**
 * Public tracking by RootsLocker shipment number + destination postcode, for the customer or a gift recipient.
 * The postcode is sent in the request body (never in the URL); the number may be prefilled from ?n=SH-XXXXXX.
 */
export function TrackShipment() {
  const prefill = useSearchParams().get('n') ?? '';
  const [result, setResult] = useState<TrackResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The postcode is required: only a destination without postcodes (e.g. Hong Kong) may leave it empty, by saying so.
  const [noPostcode, setNoPostcode] = useState(false);
  const [postcodeError, setPostcodeError] = useState<string>();

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const postalCode = noPostcode ? '' : String(f.get('postalCode') ?? '').trim();
    if (!noPostcode && !postalCode) {
      setPostcodeError(t('site.track.postcodeRequired'));
      setResult(undefined);
      setError(undefined);
      e.currentTarget.querySelector<HTMLInputElement>('input[name="postalCode"]')?.focus();
      return;
    }
    setPostcodeError(undefined);
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await api<TrackResult>('/public/track', { realm: 'public', body: { shipmentNumber: f.get('shipmentNumber'), postalCode } }));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? t('site.track.notFound') : err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr] lg:items-start">
      <Card>
        <form onSubmit={submit} className="grid gap-4" data-testid="track-form">
          <Input name="shipmentNumber" label={t('site.track.number')} hint={t('site.track.numberHint')} required maxLength={20} defaultValue={prefill} autoComplete="off" />
          {!noPostcode && (
            <Input name="postalCode" label={t('site.track.postcode')} hint={t('site.track.postcodeHint')} error={postcodeError} maxLength={20} autoComplete="postal-code" aria-required="true" onChange={() => postcodeError && setPostcodeError(undefined)} />
          )}
          <Checkbox name="noPostcode" label={t('site.track.noPostcode')} checked={noPostcode} onChange={(ev) => { setNoPostcode(ev.target.checked); setPostcodeError(undefined); }} />
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" loading={busy}>{t('site.track.submit')}</Button>
        </form>
      </Card>
      {result ? (
        <Card>
          <h2 className="font-display text-2xl font-semibold text-navy-900" data-testid="track-status">{shipmentStatusLabel(result.status, result.itemCount)}</h2>
          <div className="mt-4">
            <DefinitionList
              rows={[
                [t('site.track.shipment'), result.shipmentNumber],
                [t('site.track.destination'), result.destinationCountryName],
                [t('site.track.carrier'), result.carrierName ?? t('site.track.carrierPending')],
                [
                  t('site.track.carrierNumber'),
                  result.trackingNumber ? (
                    result.trackingUrl ? <a className="font-mono text-accent-700 underline" href={result.trackingUrl} target="_blank" rel="noopener noreferrer">{result.trackingNumber}</a> : <span className="font-mono">{result.trackingNumber}</span>
                  ) : (
                    t('site.track.carrierNumberPending')
                  ),
                ],
                ...(result.estimatedDeliveryDays ? [[t('site.track.eta'), t('site.track.etaValue', { min: result.estimatedDeliveryDays.min, max: result.estimatedDeliveryDays.max })] as [string, string]] : []),
              ]}
            />
          </div>
          <h3 className="mb-4 mt-6 font-bold">{t('site.track.timeline')}</h3>
          <ShipmentTimeline events={result.events} itemCount={result.itemCount} />
        </Card>
      ) : (
        <div className="rounded-3xl border border-dashed border-line p-6 text-sm text-muted">{t('site.track.help')}</div>
      )}
    </div>
  );
}
