'use client';

import Link from 'next/link';
import { SUPPORT_CONTACT, decidingRuleType, getCountry, isNotShippable, shipCheckEmailUrl, shipCheckWhatsAppUrl, verdictOf, type HsClassification, type HsSuggestion, type ShipCheckResult, type ShipRuleView, type ShipStatus } from '@rootslocker/shared';
import { Badge, cx } from '@/components/ui';
import { messages, t } from '@/i18n';

export const countryName = (code: string) => getCountry(code)?.name ?? code;

export interface PublicNotice {
  country: string;
  severity: 'info' | 'warning';
  text: string;
  sourceUrl?: string;
}

const TONE: Record<ShipStatus, 'green' | 'accent' | 'red' | 'blue'> = { allowed: 'green', limited: 'accent', needs_review: 'blue', restricted: 'red', prohibited: 'red' };

/** Simple line icons (24×24, stroke = currentColor). */
export const ICON = {
  allowed: 'M20 6 9 17l-5-5',
  limited: 'M12 3 2 20h20L12 3zm0 6v5m0 3h.01',
  prohibited: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-3 6 6 6m0-6-6 6',
  restricted: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-3 6 6 6m0-6-6 6',
  needs_review: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-2.5 6.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5V14m0 3h.01',
  export: 'M4 20h16M12 16V4m0 0-5 5m5-5 5 5',
  import: 'M4 20h16M12 4v12m0 0-5-5m5 5 5-5',
  carrier: 'M2 7h11v9H2zM13 10h4l3 3v3h-7M5.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm11 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 8v5m0-8h.01',
  whatsapp: 'M4 20l1.3-3.9A8 8 0 1 1 8 19l-4 1zm5-11c0 3 3 6 6 6l1.2-1.4-2-1-1 .9a4.5 4.5 0 0 1-2.7-2.7l.9-1-1-2L9 9z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2',
} as const;

export function LineIcon({ d, className = 'h-5 w-5' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function StatusBadge({ status, short }: { status: ShipStatus; short?: boolean }) {
  return (
    <Badge tone={TONE[status]}>
      <span className="inline-flex items-center gap-1"><LineIcon d={ICON[status]} className="h-3.5 w-3.5" />{t(`site.shipCheck.${short ? 'statusShort' : 'status'}.${status}`)}</span>
    </Badge>
  );
}

export function NoticeBanner({ notices }: { notices: PublicNotice[] }) {
  if (!notices.length) return null;
  return (
    <div className="space-y-2" data-testid="ship-check-notices">
      {notices.map((n) => (
        <div key={n.text} role="note" className={cx('flex gap-3 rounded-2xl border-l-4 px-4 py-3 text-sm', n.severity === 'warning' ? 'border-accent-400 bg-accent-50' : 'border-navy-300 bg-navy-50')}>
          <LineIcon d={ICON.info} className="mt-0.5 h-4 w-4 shrink-0 text-navy-800" />
          <p className="text-charcoal-900">
            {n.text}
            {n.sourceUrl && <> <a href={n.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline">{t('site.shipCheck.source')}</a></>}
          </p>
        </div>
      ))}
    </div>
  );
}

export function WhatsAppButton({ number, product, quantity, category, hsCode, destination, status, className }: {
  number: string; product?: string; quantity?: number; category?: string; hsCode?: string; destination?: string; status?: ShipStatus; className?: string;
}) {
  const href = shipCheckWhatsAppUrl(number, { product, quantity, hsCode, category, destination: destination && countryName(destination), status });
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="whatsapp-button"
      title={t('site.shipCheck.whatsappHelp')}
      className={cx('inline-flex items-center justify-center gap-2 rounded-full bg-accent-400 px-5 py-3 text-sm font-semibold text-navy-950 transition hover:bg-accent-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600', className)}
    >
      <LineIcon d={ICON.whatsapp} />
      {t('site.shipCheck.whatsapp')}
    </a>
  );
}

/** The same enquiry by email, for visitors who do not use WhatsApp. */
export function EmailUsButton({ product, quantity, category, hsCode, destination, status, className }: {
  product?: string; quantity?: number; category?: string; hsCode?: string; destination?: string; status?: ShipStatus; className?: string;
}) {
  const href = shipCheckEmailUrl(SUPPORT_CONTACT.email, { product, quantity, hsCode, category, destination: destination && countryName(destination), status });
  return (
    <a
      href={href}
      data-testid="email-button"
      className={cx('inline-flex items-center justify-center gap-2 rounded-full border border-navy-800/25 bg-white px-5 py-3 text-sm font-semibold text-navy-900 transition hover:border-navy-800/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600', className)}
    >
      {t('site.shipCheck.email')}
    </a>
  );
}

/** Step 1: the suggested category in plain words; the customer can pick another code or our category. */
export function CategoryPanel({ classification, categoryNames, selected, categories, chosenCategory, onPickCode, onPickCategory, busy }: {
  classification: HsClassification;
  categoryNames: string[];
  selected: string;
  categories: { id: string; name: string }[];
  chosenCategory?: string;
  onPickCode?: (s: HsSuggestion) => void;
  onPickCategory?: (id: string) => void;
  busy?: boolean;
}) {
  const options: HsSuggestion[] = [classification, ...classification.alternatives];
  const current = options.find((o) => o.hsCode === selected) ?? classification;
  return (
    <div className="rounded-2xl bg-mist-100 p-5" data-testid="ship-check-category">
      <p className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.shipCheck.categoryTitle')}</p>
      <p className="mt-2 text-xl font-semibold text-navy-900">{current.description}</p>
      <p className="mt-1 text-sm text-muted">
        {categoryNames.join(' / ')}
        {categoryNames.length > 0 && ' · '}
        {t('site.shipCheck.hsCode', { code: current.hsCode })}
        {current.hsCode === classification.hsCode && !chosenCategory && <> · {t(`site.shipCheck.confidence.${classification.confidence}`)}</>}
      </p>
      {(onPickCode || onPickCategory) && (
        <details className="mt-4" open={classification.confidence === 'low'}>
          <summary className="cursor-pointer text-sm font-semibold text-navy-800">{t('site.shipCheck.notRight')}</summary>
          {onPickCode && options.length > 1 && (
            <div className="mt-3">
              <p className="text-sm text-charcoal-800">{t('site.shipCheck.otherCodes')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {options.map((o) => (
                  <button key={o.hsCode} type="button" disabled={busy} aria-pressed={o.hsCode === current.hsCode && !chosenCategory} onClick={() => onPickCode(o)}
                    className={cx('rounded-full border px-3.5 py-2 text-left text-sm transition disabled:opacity-60', o.hsCode === current.hsCode && !chosenCategory ? 'border-navy-800 bg-navy-800 text-white' : 'border-line bg-white text-charcoal-900 hover:border-navy-800/50')}>
                    {o.description} <span className="opacity-70">({o.hsCode})</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {onPickCategory && (
            <label className="mt-3 block text-sm">
              <span className="text-charcoal-800">{t('site.shipCheck.chooseCategory')}</span>
              <select value={chosenCategory ?? ''} disabled={busy} onChange={(e) => e.target.value && onPickCategory(e.target.value)} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm" data-testid="category-select">
                <option value="">—</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
        </details>
      )}
    </div>
  );
}

function RuleLine({ r, destination }: { r: ShipRuleView; destination: string }) {
  return (
    <li className="rounded-xl bg-white p-3" data-testid={`rule-${r.ruleId}`}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={r.effectiveStatus} short />
        {!r.verified && <span className="text-xs text-muted">{t('site.shipCheck.beingConfirmed')}</span>}
        {r.country === 'EU' && <span className="text-xs text-muted">{t('site.shipCheck.viaEu')}</span>}
      </div>
      <p className="mt-2 text-sm text-charcoal-900">{r.customerExplanation}</p>
      {r.quantityExceeded ? (
        <p className="mt-1 text-sm font-semibold text-accent-800" data-testid="quantity-warning">
          {t('site.shipCheck.quantityOver', { country: countryName(destination), limit: r.quantityExceeded.limit, unit: r.quantityExceeded.unit, quantity: r.quantityExceeded.quantity })}
        </p>
      ) : r.maxQuantity ? (
        <p className="mt-1 text-xs text-muted">{t('site.shipCheck.quantityLimit', { limit: r.maxQuantity.value, unit: r.maxQuantity.unit })}</p>
      ) : null}
      {r.sourceUrl && <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-navy-800 underline">{t('site.shipCheck.source')}</a>}
    </li>
  );
}

/** Steps 2–3 combined: one status, why, every matching rule grouped, the disclaimer and WhatsApp. */
export function ResultPanel({ result, product, category, whatsappNumber, compact }: {
  result: ShipCheckResult; product: string; category?: string; whatsappNumber: string; compact?: boolean;
}) {
  const s = result.status;
  const country = countryName(result.destination);
  // Name the kind of rule that decided the result (export / destination customs / carrier).
  const cause = decidingRuleType(result);
  // One headline per verdict, the same words wherever a result is shown; the intro below says which rules decided it.
  const headline = t(`site.shipCheck.verdict.${verdictOf(s)}`, { country });
  const intro = cause ? t(`site.shipCheck.headlineIntro.${s as 'limited' | 'restricted' | 'prohibited'}.${cause}`, { country }) : t(`site.shipCheck.statusIntro.${s}`);
  const reasons = s === 'needs_review' ? result.reviewReasons.map((r) => t(`site.shipCheck.reviewReason.${r}`)) : [];
  const ring = { allowed: 'border-earth-sage', limited: 'border-accent-400', needs_review: 'border-navy-300', restricted: 'border-earth-clay', prohibited: 'border-earth-clay' }[s];
  const groups = (['export', 'import', 'carrier'] as const).filter((g) => result.rules[g].length);
  return (
    <section aria-live="polite" className={cx('rounded-3xl border-2 bg-white', compact ? 'p-4' : 'p-5 sm:p-7', ring)} data-testid="ship-check-result" data-status={s}>
      {!compact && <p className="text-sm font-medium text-muted">{t('site.shipCheck.resultTitle', { country })}</p>}
      <h2 className={cx('flex items-center gap-3 font-display font-bold text-navy-900', compact ? 'text-lg' : 'mt-2 text-2xl sm:text-3xl')}>
        <span className={cx('flex shrink-0 items-center justify-center rounded-full', compact ? 'h-8 w-8' : 'h-11 w-11', {
          allowed: 'bg-[#E4EBDD] text-[#34432A]', limited: 'bg-accent-100 text-accent-800', needs_review: 'bg-navy-50 text-navy-800', restricted: 'bg-[#F6E1DA] text-[#7A3522]', prohibited: 'bg-[#F6E1DA] text-[#7A3522]',
        }[s])}>
          <LineIcon d={ICON[s]} className={compact ? 'h-4 w-4' : 'h-6 w-6'} />
        </span>
        <span data-testid="ship-check-status" data-cause={cause}>{headline}</span>
      </h2>
      <p className="mt-3 text-charcoal-800" data-testid="ship-check-intro">{intro}</p>
      {reasons.length > 0 && (
        <ul className="mt-2 space-y-1">
          {reasons.map((r) => <li key={r} className="flex gap-2 text-sm text-charcoal-900"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-500" />{r}</li>)}
        </ul>
      )}
      {groups.length > 0 && (
        <div className="mt-5 space-y-4">
          {groups.map((g) => (
            <div key={g} data-testid={`group-${g}`}>
              <p className="flex items-center gap-2 text-sm font-semibold text-navy-900"><LineIcon d={ICON[g]} className="h-4 w-4" />{t(`site.shipCheck.group.${g}`)}</p>
              <ul className="mt-2 space-y-2 rounded-2xl bg-mist-100 p-2">{result.rules[g].map((r) => <RuleLine key={r.ruleId} r={r} destination={result.destination} />)}</ul>
            </div>
          ))}
        </div>
      )}
      <p className="mt-5 rounded-xl border-l-4 border-accent-400 bg-accent-50 px-4 py-3 text-sm text-charcoal-900" data-testid="ship-check-disclaimer">{t('site.shipCheck.disclaimer')}</p>
      {!compact && !isNotShippable(s) && (
        <p className="mt-5">
          <Link href={`/shipping-calculator/?country=${result.destination}`} className="font-semibold text-navy-800 underline underline-offset-2" data-testid="ship-check-next">{t('site.shipCheck.nextEstimate')} →</Link>
        </p>
      )}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <WhatsAppButton number={whatsappNumber} product={product} quantity={result.quantity} category={category} hsCode={result.hsCode} destination={result.destination} status={s} className="w-full sm:w-auto" />
        <EmailUsButton product={product} quantity={result.quantity} category={category} hsCode={result.hsCode} destination={result.destination} status={s} className="w-full sm:w-auto" />
      </div>
    </section>
  );
}

export const exampleProducts = () => messages<string[]>('site.shipCheck.exampleList');
