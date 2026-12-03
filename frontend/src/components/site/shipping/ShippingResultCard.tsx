'use client';

import { approxFromInr, estimateLabel, type AllInTotal, formatMoney, SUPPORT_CONTACT, type CurrencyCode, type ServiceEstimate } from '@rootslocker/shared';
import { cx } from '@/components/ui';
import { t } from '@/i18n';
import { date, inrWhole } from '@/lib/format';
import { transitRangeLabel } from '@/lib/transit';

const BADGE_STYLE: Record<ServiceEstimate['estimateType'], string> = {
  verified_quote: 'bg-navy-800 text-mist-50',
  published_tariff_benchmark: 'border border-accent-600 bg-accent-100 text-accent-700',
  configured_estimate: 'border border-accent-600 bg-accent-100 text-accent-700',
  estimated_range: 'border border-accent-600 bg-accent-100 text-accent-700',
  quote_required: 'bg-mist-200 text-charcoal-800',
};

export function EstimateBadge({ type }: { type: ServiceEstimate['estimateType'] }) {
  return (
    <span data-testid="estimate-badge" className={cx('inline-flex rounded-full px-3 py-1 text-xs font-bold', BADGE_STYLE[type])}>
      {t(`site.calc.badge.${type}`)}
    </span>
  );
}

function Row({ label, value, strong, sub }: { label: string; value: string; strong?: boolean; sub?: string }) {
  return (
    <div className={cx('flex items-start justify-between gap-4 py-2', strong && 'border-t border-line pt-3')}>
      <dt className={cx('text-sm', strong ? 'font-semibold text-charcoal-900' : 'text-charcoal-800')}>
        {label}
        {sub && <span className="block text-xs font-normal text-muted">{sub}</span>}
      </dt>
      <dd className={cx('shrink-0 text-right', strong ? 'text-xl font-bold text-navy-900' : 'font-semibold text-charcoal-900')}>{value}</dd>
    </div>
  );
}

export interface MoneyView {
  /** Currency shown next to INR (visitor's preferred, else inferred from the destination). */
  currency?: CurrencyCode;
  rates: Partial<Record<CurrencyCode, number>>;
}

/** "≈ ¥1,23,456 (approximate)" for one INR amount, or undefined when there is no second currency or rate. */
export function approxLabel(paise: number, m: MoneyView): string | undefined {
  const money = m.currency ? approxFromInr(paise, m.currency, m.rates) : undefined;
  return money ? t('site.calc.approx', { amount: formatMoney(money) }) : undefined;
}

export function approxRangeLabel(minPaise: number, maxPaise: number, m: MoneyView): string | undefined {
  const lo = m.currency ? approxFromInr(minPaise, m.currency, m.rates) : undefined;
  const hi = m.currency ? approxFromInr(maxPaise, m.currency, m.rates) : undefined;
  return lo && hi ? t('site.calc.approxRange', { from: formatMoney(lo), to: formatMoney(hi) }) : undefined;
}

export function ShippingResultCard({
  s,
  money,
  onRequestQuote,
  allIn,
  gstExport,
}: {
  s: ServiceEstimate;
  /** Kept for callers; the handling fee is part of the single shipping charge and is no longer shown apart. */
  handling?: { pct: number; minInr: number };
  money: MoneyView;
  onRequestQuote: (s: ServiceEstimate) => void;
  /** The all-in total for the customer's chosen way of buying (service fee + shipping). */
  allIn?: AllInTotal;
  /** The customer is outside India: no GST (exports), shown as a GST line of ₹0 so the total is clearly complete. */
  gstExport?: boolean;
}) {
  const priced = s.estimateType !== 'quote_required' && s.carrierAmountInr !== undefined;
  const isRange = s.estimateType === 'estimated_range' && s.carrierAmountMaxInr !== undefined;
  const range = (lo?: number, hi?: number) => (lo !== undefined && hi !== undefined && hi !== lo ? `${inrWhole(lo)}–${inrWhole(hi)}` : inrWhole(lo));
  const totalApprox = priced ? (isRange ? approxRangeLabel(s.totalBeforeTaxesInr!, s.totalBeforeTaxesMaxInr!, money) : approxLabel(s.totalBeforeTaxesInr!, money)) : undefined;
  return (
    <article className="rounded-3xl border border-line bg-white p-6" aria-labelledby={`result-${s.serviceType}`} data-testid={`result-${s.serviceType}`} data-estimate-type={s.estimateType}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id={`result-${s.serviceType}`} className="font-display text-2xl font-semibold text-navy-900">{t(`site.plans.${s.serviceType.toLowerCase()}.name`)}</h3>
          {(s.displayName || s.carrierName) && <p className="text-sm text-muted">{estimateLabel(s)}</p>}
        </div>
        <EstimateBadge type={s.estimateType} />
      </div>

      {priced ? (
        <>
          {isRange && (
            <div className="mt-5" data-testid="range-headline">
              <p className="font-display text-3xl font-semibold text-navy-900">
                {t('site.calc.rangeHeadline', { from: inrWhole(s.totalBeforeTaxesInr), to: inrWhole(s.totalBeforeTaxesMaxInr) })}
              </p>
              <p className="mt-2 text-sm text-charcoal-800">
                {t('site.calc.rangeNote', { billed: s.chargeableWeightKg ?? '', lo: s.rangeFromKg ?? '', hi: s.rangeToKg ?? '' })}
              </p>
            </div>
          )}
          {/* One shipping charge: the carrier's rate, any fuel surcharge and our handling, never shown apart.
              With an all-in box below, the charge is its first line there, so it is not repeated here. */}
          {!allIn && <dl className="mt-5">
            <Row
              label={isRange ? t('site.calc.rangeTotalLabel') : t('site.calc.shippingCharge')}
              sub={[t('site.calc.shippingChargeSub'), totalApprox].filter(Boolean).join(' · ')}
              value={isRange ? range(s.totalBeforeTaxesInr, s.totalBeforeTaxesMaxInr) : inrWhole(s.totalBeforeTaxesInr)}
              strong
            />
          </dl>}
          {allIn && (
            <div className="mt-4 rounded-2xl bg-mist-100 p-4" data-testid="all-in">
              <dl>
                <Row label={t('site.calc.shippingCharge')} sub={[t('site.calc.shippingChargeSub'), totalApprox].filter(Boolean).join(' · ')} value={isRange ? range(s.totalBeforeTaxesInr, s.totalBeforeTaxesMaxInr) : inrWhole(s.totalBeforeTaxesInr)} />
                {allIn.serviceFeeInr !== undefined ? (
                  <Row label={t(`site.calc.serviceFee.${allIn.mode}`)} value={inrWhole(allIn.serviceFeeInr)} />
                ) : (
                  <p className="py-2 text-xs text-muted" data-testid="all-in-needs-value">{t('site.calc.serviceFeeNeedsValue')}</p>
                )}
                {allIn.forwardingFeeInr !== undefined && <Row label={t('site.calc.serviceFee.OWN_PURCHASES')} value={inrWhole(allIn.forwardingFeeInr)} />}
                {allIn.gstInr !== undefined && allIn.gstPct !== undefined && (
                  <Row
                    label={t('site.calc.gstLine', { pct: allIn.gstPct })}
                    sub={t('site.calc.gstSplit', { half: allIn.gstPct / 2, scope: t(`site.calc.gstScope.${allIn.gstScope ?? 'all'}`) })}
                    value={isRange ? range(allIn.gstInr, allIn.gstMaxInr) : inrWhole(allIn.gstInr)}
                  />
                )}
                {gstExport && allIn.gstInr === undefined && <Row label={t('site.calc.gstExport')} sub={t('site.calc.gstExportSub')} value={inrWhole(0)} />}
                {allIn.totalInr !== undefined && (
                  <Row
                    label={t('site.calc.allInTotal')}
                    sub={isRange ? approxRangeLabel(allIn.totalInr, allIn.totalMaxInr ?? allIn.totalInr, money) : approxLabel(allIn.totalInr, money)}
                    value={isRange ? range(allIn.totalInr, allIn.totalMaxInr) : inrWhole(allIn.totalInr)}
                    strong
                  />
                )}
              </dl>
              {allIn.totalInr !== undefined && <p className="mt-1 text-xs text-muted">{t('site.calc.allInNote')}</p>}
            </div>
          )}
          {!s.fuelSurcharge && <p className="mt-2 text-xs text-muted" data-testid="fuel-note">{t(s.fuelIncluded ? 'site.calc.fuelIncludedNote' : 'site.calc.fuelNotIncluded')}</p>}
          {totalApprox && <p className="mt-1 text-xs text-muted">{t('site.calc.approxNote')}</p>}
          {s.illustrative && (
            <p className="mt-3 rounded-xl bg-accent-100 p-3 text-xs text-charcoal-800" role="note">
              {t('site.calc.illustrativeNote', { kind: t(`site.calc.illustrativeKind.${s.estimateType}`) })}
            </p>
          )}
          {s.chargeableWeightKg !== undefined && (
            <p className="mt-3 text-xs text-muted">
              {t('site.calc.chargeableWeight')}: <span className="font-semibold text-charcoal-800">{s.chargeableWeightKg} kg</span>
              {!s.chargeableWeightConfirmed && <> — {t('site.calc.chargeableUnconfirmed')}</>}
            </p>
          )}
        </>
      ) : (
        <div className="mt-5 space-y-2" data-testid="no-rate">
          <p className="font-semibold text-charcoal-900">{t(`site.calc.quoteReason.${s.quoteRequiredReason ?? 'NO_RATE_DATA'}`, { reply: SUPPORT_CONTACT.replyTime })}</p>
          {s.chargeableWeightKg !== undefined && <p className="text-sm text-muted">{t('site.calc.quoteWeightKnown', { weight: s.chargeableWeightKg })}</p>}
        </div>
      )}

      <div className="mt-5 rounded-2xl bg-mist-100 p-4 text-sm">
        <p className="font-semibold text-charcoal-900">{t('site.calc.transit')}: {transitRangeLabel(s.transit)}</p>
        <p className="mt-1 text-xs text-muted">{t('site.calc.transitNote')}</p>
      </div>

      {priced && (
        <div className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-widest text-navy-800">{t('site.calc.included')}</h4>
            <ul className="mt-2 space-y-1 text-charcoal-800">{s.included.map((k) => <li key={k}>✓ {t(`site.calc.lines.${k}`)}</li>)}</ul>
          </div>
          <div>
            <h4 className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.calc.excluded')}</h4>
            <ul className="mt-2 space-y-1 text-muted">
              {s.excludedText ? s.excludedText.map((x) => <li key={x}>– {x}</li>) : s.excluded.map((k) => <li key={k}>– {t(`site.calc.lines.${k}`)}</li>)}
              {s.extraCharges?.map((x) => <li key={x}>– {x}</li>)}
            </ul>
          </div>
        </div>
      )}

      {((s.rateSource && s.lastUpdated) || s.validUntil) && (
        <p className="mt-4 text-xs text-muted">
          {/* Customer-facing label only (carrier and service), never the internal source title of the rate card. */}
          {s.rateSource && s.lastUpdated && t('site.calc.source', { source: estimateLabel(s, ' ') || t('site.calc.sourceFallback'), date: date(s.lastUpdated) })}
          {s.rateSource && s.lastUpdated && s.validUntil && ' · '}
          {s.validUntil && t('site.calc.validUntil', { date: date(s.validUntil) })}
        </p>
      )}

      <button type="button" onClick={() => onRequestQuote(s)} className="mt-5 inline-flex w-full items-center justify-center rounded-full bg-navy-800 px-5 py-3 text-sm font-semibold text-mist-50 hover:bg-navy-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 sm:w-auto">
        {priced ? t('site.calc.requestCta') : t('site.calc.quoteFormCta')}
      </button>
    </article>
  );
}
