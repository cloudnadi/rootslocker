'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { HsClassification, HsSuggestion, ShipCheckResult } from '@rootslocker/shared';
import { Alert, Button, Select, Spinner, Textarea } from '@/components/ui';
import { messages, t } from '@/i18n';
import { track } from '@/lib/analytics';
import { api, ApiError } from '@/lib/api';
import { usePublicConfig } from '@/lib/public-config';
import { CategoryPanel, LineIcon, ResultPanel, WhatsAppButton, countryName, exampleProducts } from './ShipCheckResult';

type Outcome =
  | { status: 'OK'; productLabel: string; source: 'TEXT' | 'URL'; classification: HsClassification; result: ShipCheckResult }
  | { status: 'NEED_PRODUCT_NAME' }
  | { status: 'UNAVAILABLE'; reason: string };

type View =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; productLabel: string; classification: HsClassification; results: Record<string, ShipCheckResult>; selected: string }
  | { kind: 'needName' }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string };

/** "Can I ship this?" — public, mobile-first. All rules and AI calls run on the server. */
export function ShipChecker() {
  const { config } = usePublicConfig();
  const params = useSearchParams();
  const destinations = config.shipCheck?.destinations?.length ? config.shipCheck.destinations : ['JP'];
  const whatsapp = config.shipCheck?.whatsappNumber ?? '917306813737';
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [destination, setDestination] = useState((params.get('country') ?? '').toUpperCase());
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [fieldError, setFieldError] = useState<string>();
  const [altBusy, setAltBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const dest = destinations.includes(destination) ? destination : destinations[0]!;

  useEffect(() => {
    if (view.kind !== 'idle' && view.kind !== 'loading') resultRef.current?.focus();
  }, [view.kind]);

  async function run(q: string) {
    if (!q.trim()) {
      setFieldError(t('site.shipCheck.emptyError'));
      inputRef.current?.focus();
      return;
    }
    setFieldError(undefined);
    setView({ kind: 'loading' });
    try {
      const out = await api<Outcome>('/public/ship-check/classify', { realm: 'public', body: { query: q, destination: dest } });
      if (out.status === 'OK') {
        setView({ kind: 'done', productLabel: out.productLabel, classification: out.classification, results: { [out.classification.hsCode]: out.result }, selected: out.classification.hsCode });
        track('ship_check_result', { destination: dest, verdict: out.result.verdict, confidence: out.classification.confidence, source: out.source });
      } else if (out.status === 'NEED_PRODUCT_NAME') {
        setView({ kind: 'needName' });
        setQuery('');
        inputRef.current?.focus();
      } else setView({ kind: 'unavailable' });
    } catch (err) {
      setView({ kind: 'error', message: err instanceof ApiError && (err.status === 429 || err.status === 400) ? err.message : t('site.shipCheck.error') });
    }
  }

  async function pick(s: HsSuggestion) {
    if (view.kind !== 'done') return;
    if (view.results[s.hsCode]) return setView({ ...view, selected: s.hsCode });
    setAltBusy(true);
    try {
      const { result } = await api<{ result: ShipCheckResult }>('/public/ship-check/check', { realm: 'public', body: { hsCode: s.hsCode, destination: dest, productLabel: view.productLabel } });
      setView({ ...view, results: { ...view.results, [s.hsCode]: result }, selected: s.hsCode });
    } catch (err) {
      setView({ kind: 'error', message: err instanceof ApiError && err.status === 429 ? err.message : t('site.shipCheck.error') });
    } finally {
      setAltBusy(false);
    }
  }

  const loading = view.kind === 'loading';
  return (
    <div className="mx-auto grid max-w-3xl gap-6 px-4 pb-16 sm:px-6">
      <form
        onSubmit={(e) => { e.preventDefault(); void run(query); }}
        noValidate
        className="rounded-3xl border border-line bg-white p-5 shadow-card sm:p-7"
        aria-busy={loading || undefined}
      >
        <Textarea
          ref={inputRef}
          name="product"
          label={t('site.shipCheck.product')}
          placeholder={t('site.shipCheck.productPlaceholder')}
          hint={t('site.shipCheck.productHint')}
          rows={2}
          maxLength={600}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void run(query); } }}
          error={fieldError}
          className="text-base"
        />
        {view.kind === 'needName' && <div className="mt-3"><Alert tone="warning">{t('site.shipCheck.needProductName')}</Alert></div>}
        <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <Select label={t('site.shipCheck.destination')} value={dest} onChange={(e) => setDestination(e.target.value)}>
            {destinations.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
          </Select>
          <Button type="submit" loading={loading} className="w-full px-7 py-3 text-base sm:w-auto">
            {loading ? t('site.shipCheck.checking') : t('site.shipCheck.submit')}
          </Button>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">{t('site.shipCheck.examples')}:</span>
          {exampleProducts().map((ex) => (
            <button key={ex} type="button" disabled={loading} onClick={() => { setQuery(ex); void run(ex); }} className="rounded-full border border-line bg-mist-100 px-3 py-1.5 text-charcoal-900 hover:border-navy-800/40 disabled:opacity-60">
              {ex}
            </button>
          ))}
        </div>
      </form>

      <div ref={resultRef} tabIndex={-1} className="grid gap-4 outline-none">
        {loading && (
          <div className="rounded-3xl border border-line bg-white p-6" role="status">
            <ol className="space-y-3">
              {messages<string[]>('site.shipCheck.steps').map((s) => (
                <li key={s} className="flex items-center gap-3 text-charcoal-800"><Spinner small /> {s}</li>
              ))}
            </ol>
          </div>
        )}
        {view.kind === 'done' && (
          <>
            <CategoryPanel classification={view.classification} selected={view.selected} onPick={pick} busy={altBusy} />
            <ResultPanel
              result={view.results[view.selected]!}
              product={view.productLabel}
              classification={[view.classification, ...view.classification.alternatives].find((o) => o.hsCode === view.selected)}
              whatsappNumber={whatsapp}
            />
            <button type="button" onClick={() => { setView({ kind: 'idle' }); setQuery(''); inputRef.current?.focus(); }} className="justify-self-start text-sm font-semibold text-navy-800 underline">
              {t('site.shipCheck.again')}
            </button>
          </>
        )}
        {(view.kind === 'unavailable' || view.kind === 'error') && (
          <div className="rounded-3xl border-2 border-navy-300 bg-white p-5 sm:p-7" role="alert" data-testid="ship-check-fallback">
            <p className="flex items-start gap-3 text-charcoal-900">
              <LineIcon d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5v5m0 3h.01" className="mt-0.5 h-5 w-5 shrink-0 text-navy-800" />
              {view.kind === 'unavailable' ? t('site.shipCheck.unavailable') : view.message}
            </p>
            <p className="mt-4 text-sm text-muted">{t('site.shipCheck.disclaimer')}</p>
            <WhatsAppButton number={whatsapp} product={query} destination={dest} verdict="NEEDS_REVIEW" className="mt-4 w-full sm:w-auto" />
          </div>
        )}
      </div>
    </div>
  );
}
