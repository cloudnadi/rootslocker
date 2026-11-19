import { t } from '@/i18n';

const bar = 'rounded-full bg-mist-200 motion-safe:animate-pulse';

/**
 * Shown while the calculator loads (it reads the URL's search parameters, so the static page ships only this).
 * It reserves the calculator's height so the footer and everything below do not jump when the real form replaces it
 * (BUG-006: Cumulative Layout Shift 0.29 on desktop). Keep `min-h` close to the loaded calculator:
 * about 1480 px side by side (lg and up), about 2600 px stacked.
 */
export function CalculatorSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t('common.loading')}
      data-testid="calculator-skeleton"
      className="mx-auto grid min-h-[2600px] max-w-7xl content-start gap-8 px-4 pb-20 sm:px-6 lg:min-h-[1477px] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:items-start"
    >
      <div className="rounded-3xl border border-line bg-white p-5 sm:p-8">
        <div className={`${bar} h-8 w-56`} />
        <div className="mt-8 space-y-6">
          {[40, 24, 32, 28, 36, 20].map((w, i) => (
            <div key={i} className="space-y-3">
              <div className={`${bar} h-3 w-24`} />
              <div className={`${bar} h-11`} style={{ width: `${w + 60}%` }} />
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-3xl border border-line bg-white p-5 sm:p-8">
        <div className={`${bar} h-6 w-40`} />
        <div className={`${bar} mt-4 h-24 w-full`} />
      </div>
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  );
}
