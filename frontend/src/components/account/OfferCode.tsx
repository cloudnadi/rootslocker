'use client';

import { useEffect, useState } from 'react';
import type { OfferPreview } from '@rootslocker/shared';
import { Alert, Button, Input } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { inr } from '@/lib/format';

/** What is being bought, as POST /me/checkout/preview expects it. */
export type OfferContext =
  | { type: 'QUOTATION'; quotationId: string }
  | { type: 'STORE_ORDER'; items: { productId: string; quantity: number }[] }
  | { type: 'GIFT'; productId: string; quantity: number };

/** Errors from placing an order after which the offer box is reloaded without the code. */
export const OFFER_RETRY_CODES = new Set(['OFFER_CHANGED', 'OFFER_NOT_APPLICABLE']);

/** The customer's choice, sent with the order so the server can check it again. */
export interface OfferSelection {
  /** The code the customer applied (absent when only an automatic offer applies). */
  offerCode?: string;
  /** The discount shown to the customer; absent when the preview could not be loaded. */
  expectedDiscountInr?: number;
  preview?: OfferPreview;
}

/**
 * Discount code entry for checkout. Shows any automatic offer the customer qualifies for, lets them apply a code, and
 * reports the resulting discount and amount to pay. The server works the amount out; this only displays it.
 */
export function OfferCode({ context, onChange }: { context: OfferContext; onChange: (s: OfferSelection) => void }) {
  const [input, setInput] = useState('');
  const [code, setCode] = useState<string>();
  const [preview, setPreview] = useState<OfferPreview>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const contextKey = JSON.stringify(context);

  const fetchPreview = (nextCode?: string) =>
    api<OfferPreview>('/me/checkout/preview', { body: { context: JSON.parse(contextKey) as OfferContext, ...(nextCode ? { code: nextCode } : {}) } });

  function apply(p: OfferPreview, nextCode?: string) {
    setError(undefined);
    if (p.codeStatus && !p.codeStatus.ok) {
      // Keep whatever applied before; just explain why the code does not.
      setError(p.codeStatus.message);
      if (!code) {
        setPreview({ ...p, codeStatus: undefined });
        onChange({ expectedDiscountInr: p.discountInr, preview: p });
      }
      return;
    }
    setCode(nextCode);
    setPreview(p);
    onChange({ offerCode: nextCode, expectedDiscountInr: p.discountInr, preview: p });
  }

  function fail(e: unknown) {
    setError(e instanceof ApiError && e.status < 500 ? e.message : t('offers.unavailable'));
    onChange({});
  }

  async function load(nextCode?: string) {
    setBusy(true);
    try {
      apply(await fetchPreview(nextCode), nextCode);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  // Automatic offers show without a code; the context changes when the cart does.
  useEffect(() => {
    let live = true;
    fetchPreview(code)
      .then((p) => live && apply(p, code))
      .catch((e: unknown) => live && fail(e));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when what is being bought changes
  }, [contextKey]);

  const applied = preview?.applied;
  const status = preview?.codeStatus;
  return (
    <div className="space-y-3" data-testid="offer-code">
      {/* Not a <form>: this sits inside other checkout forms. Enter applies the code. */}
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Input
            label={t('offers.label')}
            placeholder={t('offers.placeholder')}
            value={input}
            maxLength={40}
            autoComplete="off"
            onChange={(e) => setInput(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (input.trim()) void load(input.trim());
            }}
          />
        </div>
        <Button type="button" variant="secondary" loading={busy} disabled={!input.trim()} onClick={() => void load(input.trim())}>{t('offers.apply')}</Button>
      </div>
      {error && <Alert tone="warning">{error}</Alert>}
      {applied && (
        <div className="rounded-xl bg-accent-50 px-4 py-3 text-sm" data-testid="offer-applied">
          <p className="font-semibold">{t(applied.automatic ? 'offers.appliedAutomatically' : 'offers.applied', { label: applied.label })}</p>
          {applied.description && <p className="text-charcoal-700">{applied.description}</p>}
          {status?.ok && status.betterOfferApplied && <p className="mt-1 text-charcoal-700">{t('offers.betterApplied', { code: status.code, label: applied.label })}</p>}
          <p className="mt-2 flex justify-between"><span>{t('offers.discount')}</span><span data-testid="offer-discount">−{inr(applied.discountInr)}</span></p>
          <p className="flex justify-between font-bold"><span>{t('offers.payable')}</span><span data-testid="offer-payable">{inr(preview.payableInr)}</span></p>
          {code && (
            <button type="button" className="mt-1 text-xs underline" onClick={() => { setInput(''); void load(undefined); }}>{t('offers.remove')}</button>
          )}
        </div>
      )}
    </div>
  );
}
