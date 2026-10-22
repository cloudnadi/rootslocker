'use client';

import type { ServiceEstimate } from '@rootslocker/shared';
import { cx } from '@/components/ui';
import { t } from '@/i18n';
import { date, inrShort } from '@/lib/format';
import { transitRangeLabel } from '@/lib/transit';

const BADGE_STYLE: Record<ServiceEstimate['estimateType'], string> = {
  verified_quote: 'bg-forest-800 text-ivory-50',
  published_tariff_benchmark: 'border border-brass-600 bg-brass-100 text-brass-700',
  configured_estimate: 'border border-brass-600 bg-brass-100 text-brass-700',
  quote_required: 'bg-ivory-200 text-charcoal-800',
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
      <dd className={cx('shrink-0 text-right', strong ? 'text-xl font-bold text-forest-900' : 'font-semibold text-charcoal-900')}>{value}</dd>
    </div>
  );
}

export function ShippingResultCard({
  s,
  handling,
  onRequestQuote,
}: {
  s: ServiceEstimate;
  handling: { pct: number; minInr: number };
  onRequestQuote: () => void;
}) {
  const priced = s.estimateType !== 'quote_required' && s.carrierAmountInr !== undefined;
  return (
    <article className="rounded-3xl border border-line bg-white p-6" aria-labelledby={`result-${s.serviceType}`} data-testid={`result-${s.serviceType}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id={`result-${s.serviceType}`} className="font-serif text-2xl font-semibold text-forest-900">{t(`site.plans.${s.serviceType.toLowerCase()}.name`)}</h3>
          {s.carrierName && <p className="text-sm text-muted">{[s.carrierName, s.serviceName].filter(Boolean).join(' · ')}</p>}
        </div>
        <EstimateBadge type={s.estimateType} />
      </div>

      {priced ? (
        <>
          <dl className="mt-5">
            <Row label={t('site.calc.carrierCharge')} value={inrShort(s.carrierAmountInr)} />
            <Row label={t('site.calc.handlingFee')} sub={t('site.calc.handlingRule', { pct: handling.pct, min: inrShort(handling.minInr) })} value={inrShort(s.handlingFeeInr)} />
            <Row label={t('site.calc.totalBeforeTaxes')} value={inrShort(s.totalBeforeTaxesInr)} strong />
          </dl>
          {s.illustrative && (
            <p className="mt-3 rounded-xl bg-brass-100 p-3 text-xs text-charcoal-800" role="note">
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
        <div className="mt-5 space-y-2">
          <p className="font-semibold text-charcoal-900">{t('site.calc.quoteRequired')}</p>
          {s.quoteRequiredReason && <p className="text-sm text-muted">{t(`site.calc.quoteReason.${s.quoteRequiredReason}`, { weight: s.chargeableWeightKg ?? '' })}</p>}
        </div>
      )}

      <div className="mt-5 rounded-2xl bg-ivory-100 p-4 text-sm">
        <p className="font-semibold text-charcoal-900">{t('site.calc.transit')}: {transitRangeLabel(s.transit)}</p>
        <p className="mt-1 text-xs text-muted">{t('site.calc.transitNote')}</p>
      </div>

      {priced && (
        <div className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-widest text-forest-800">{t('site.calc.included')}</h4>
            <ul className="mt-2 space-y-1 text-charcoal-800">{s.included.map((k) => <li key={k}>✓ {t(`site.calc.lines.${k}`)}</li>)}</ul>
          </div>
          <div>
            <h4 className="text-xs font-bold uppercase tracking-widest text-brass-700">{t('site.calc.excluded')}</h4>
            <ul className="mt-2 space-y-1 text-muted">
              {s.excluded.map((k) => <li key={k}>– {t(`site.calc.lines.${k}`)}</li>)}
              {s.extraCharges?.map((x) => <li key={x}>– {x}</li>)}
            </ul>
          </div>
        </div>
      )}

      {(s.rateSource || s.validUntil) && (
        <p className="mt-4 text-xs text-muted">
          {s.rateSource && (s.lastUpdated ? t('site.calc.source', { source: s.rateSource.title, date: date(s.lastUpdated) }) : s.rateSource.title)}
          {s.validUntil && <> · {t('site.calc.validUntil', { date: date(s.validUntil) })}</>}
        </p>
      )}

      <button type="button" onClick={onRequestQuote} className="mt-5 inline-flex w-full items-center justify-center rounded-full bg-forest-800 px-5 py-3 text-sm font-semibold text-ivory-50 hover:bg-forest-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass-600 sm:w-auto">
        {t('site.calc.requestCta')}
      </button>
    </article>
  );
}
