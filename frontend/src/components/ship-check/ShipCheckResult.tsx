'use client';

import { getCountry, shipCheckWhatsAppUrl, type HsClassification, type HsSuggestion, type ShipCheckResult, type ShipVerdict } from '@rootslocker/shared';
import { Badge, cx } from '@/components/ui';
import { messages, t } from '@/i18n';

export const countryName = (code: string) => getCountry(code)?.name ?? code;

const TONE: Record<ShipVerdict, 'green' | 'accent' | 'red' | 'blue'> = { ALLOWED: 'green', LIMITED: 'accent', PROHIBITED: 'red', NEEDS_REVIEW: 'blue' };

/** Simple line icons (24×24, stroke = currentColor). */
const ICON = {
  ALLOWED: 'M20 6 9 17l-5-5',
  LIMITED: 'M12 3 2 20h20L12 3zm0 6v5m0 3h.01',
  PROHIBITED: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-3 6 6 6m0-6-6 6',
  NEEDS_REVIEW: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-2.5 6.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5V14m0 3h.01',
  EXPORT: 'M4 20h16M12 16V4m0 0-5 5m5-5 5 5',
  IMPORT: 'M4 20h16M12 4v12m0 0-5-5m5 5 5-5',
  CARRIER: 'M2 7h11v9H2zM13 10h4l3 3v3h-7M5.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm11 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  WHATSAPP: 'M4 20l1.3-3.9A8 8 0 1 1 8 19l-4 1zm5-11c0 3 3 6 6 6l1.2-1.4-2-1-1 .9a4.5 4.5 0 0 1-2.7-2.7l.9-1-1-2L9 9z',
};

export function LineIcon({ d, className = 'h-5 w-5' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function VerdictBadge({ verdict }: { verdict: ShipVerdict }) {
  return (
    <Badge tone={TONE[verdict]}>
      <span className="inline-flex items-center gap-1"><LineIcon d={ICON[verdict]} className="h-3.5 w-3.5" />{t(`site.shipCheck.verdict.${verdict}`)}</span>
    </Badge>
  );
}

export function WhatsAppButton({ number, product, classification, hsCode, destination, verdict, className }: {
  number: string; product?: string; classification?: HsSuggestion; hsCode?: string; destination?: string; verdict?: ShipVerdict; className?: string;
}) {
  const href = shipCheckWhatsAppUrl(number, { product, hsCode: hsCode ?? classification?.hsCode, category: classification?.description, destination: destination && countryName(destination), verdict });
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="whatsapp-button"
      title={t('site.shipCheck.whatsappHelp')}
      className={cx('inline-flex items-center justify-center gap-2 rounded-full bg-accent-400 px-5 py-3 text-sm font-semibold text-navy-950 transition hover:bg-accent-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600', className)}
    >
      <LineIcon d={ICON.WHATSAPP} />
      {t('site.shipCheck.whatsapp')}
    </a>
  );
}

/** Step 1: the suggested category in plain words, with alternatives the customer can pick. */
export function CategoryPanel({ classification, selected, onPick, busy }: {
  classification: HsClassification; selected: string; onPick?: (s: HsSuggestion) => void; busy?: boolean;
}) {
  const options: HsSuggestion[] = [classification, ...classification.alternatives];
  const current = options.find((o) => o.hsCode === selected) ?? classification;
  return (
    <div className="rounded-2xl bg-mist-100 p-5" data-testid="ship-check-category">
      <p className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.shipCheck.categoryTitle')}</p>
      <p className="mt-2 text-xl font-semibold text-navy-900">{current.description}</p>
      <p className="mt-1 text-sm text-muted">
        {t('site.shipCheck.hsCode', { code: current.hsCode })}
        {current.hsCode === classification.hsCode && <> · {t(`site.shipCheck.confidence.${classification.confidence}`)}</>}
      </p>
      {onPick && options.length > 1 && (
        <div className="mt-4">
          <p className="text-sm font-medium text-charcoal-800">{t('site.shipCheck.notRight')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {options.map((o) => (
              <button
                key={o.hsCode}
                type="button"
                disabled={busy}
                aria-pressed={o.hsCode === current.hsCode}
                onClick={() => onPick(o)}
                className={cx(
                  'rounded-full border px-3.5 py-2 text-left text-sm transition disabled:opacity-60',
                  o.hsCode === current.hsCode ? 'border-navy-800 bg-navy-800 text-white' : 'border-line bg-white text-charcoal-900 hover:border-navy-800/50',
                )}
              >
                {o.description} <span className="opacity-70">({o.hsCode})</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Steps 2–3 combined: one verdict, why, the three checks, the disclaimer and the WhatsApp fallback. */
export function ResultPanel({ result, product, classification, whatsappNumber }: {
  result: ShipCheckResult; product: string; classification?: HsSuggestion; whatsappNumber: string;
}) {
  const v = result.verdict;
  const country = countryName(result.destination);
  const reasons = v === 'NEEDS_REVIEW' ? result.reviewReasons.map((r) => t(`site.shipCheck.reviewReason.${r}`)) : [];
  const explained = result.parts.filter((p) => p.explanation && (p.verdict === v || (v !== 'ALLOWED' && p.verdict !== 'ALLOWED')));
  const ring = { ALLOWED: 'border-earth-sage', LIMITED: 'border-accent-400', PROHIBITED: 'border-earth-clay', NEEDS_REVIEW: 'border-navy-300' }[v];
  return (
    <section aria-live="polite" aria-labelledby="ship-check-result-title" className={cx('rounded-3xl border-2 bg-white p-5 sm:p-7', ring)} data-testid="ship-check-result" data-verdict={v}>
      <p className="text-sm font-medium text-muted">{t('site.shipCheck.resultTitle', { country })}</p>
      <h2 id="ship-check-result-title" className="mt-2 flex items-center gap-3 font-display text-2xl font-bold text-navy-900 sm:text-3xl">
        <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-full', { ALLOWED: 'bg-[#E4EBDD] text-[#34432A]', LIMITED: 'bg-accent-100 text-accent-800', PROHIBITED: 'bg-[#F6E1DA] text-[#7A3522]', NEEDS_REVIEW: 'bg-navy-50 text-navy-800' }[v])}>
          <LineIcon d={ICON[v]} className="h-6 w-6" />
        </span>
        <span data-testid="ship-check-verdict">{t(`site.shipCheck.verdict.${v}`)}</span>
      </h2>
      <p className="mt-3 text-charcoal-800">{t(`site.shipCheck.verdictIntro.${v}`)}</p>
      {(reasons.length > 0 || explained.length > 0) && (
        <ul className="mt-3 space-y-2">
          {reasons.map((r) => <li key={r} className="flex gap-2 text-charcoal-900"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-500" />{r}</li>)}
          {explained.map((p) => <li key={p.ruleType} className="flex gap-2 font-medium text-charcoal-900"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-500" />{p.explanation}</li>)}
        </ul>
      )}

      <ul className="mt-5 grid gap-2 sm:grid-cols-3">
        {result.parts.map((p) => (
          <li key={p.ruleType} className="rounded-2xl bg-mist-100 p-3.5">
            <p className="flex items-center gap-2 text-sm font-semibold text-navy-900"><LineIcon d={ICON[p.ruleType]} className="h-4 w-4" />{t(`site.shipCheck.part.${p.ruleType}`, { country })}</p>
            <div className="mt-2"><VerdictBadge verdict={p.verdict} /></div>
            {p.basis !== 'RULE' && <p className="mt-1.5 text-xs text-muted">{t(`site.shipCheck.basis.${p.basis}`)}</p>}
            {p.sourceUrl && <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-block text-xs font-semibold text-navy-800 underline">{t('site.shipCheck.source')}</a>}
          </li>
        ))}
      </ul>

      <p className="mt-5 rounded-xl border-l-4 border-accent-400 bg-accent-50 px-4 py-3 text-sm text-charcoal-900" data-testid="ship-check-disclaimer">{t('site.shipCheck.disclaimer')}</p>
      <WhatsAppButton number={whatsappNumber} product={product} classification={classification} hsCode={result.hsCode} destination={result.destination} verdict={v} className="mt-5 w-full sm:w-auto" />
    </section>
  );
}

export const exampleProducts = () => messages<string[]>('site.shipCheck.exampleList');
