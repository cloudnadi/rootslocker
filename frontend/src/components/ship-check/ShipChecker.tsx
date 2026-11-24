'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { HsClassification, HsSuggestion, ShipCheckResult } from '@rootslocker/shared';
import { Alert, Button, Input, Select, Spinner, Textarea } from '@/components/ui';
import { messages, t } from '@/i18n';
import { track } from '@/lib/analytics';
import { api, ApiError } from '@/lib/api';
import { env } from '@/lib/env';
import { useCaptcha } from '@/lib/captcha';
import { checkQuantity } from '@/lib/ship-check-quantity';
import { CategoryPanel, EmailUsButton, ICON, LineIcon, NoticeBanner, ResultPanel, WhatsAppButton, exampleProducts, type PublicNotice } from './ShipCheckResult';

interface Options {
  countries: { code: string; name: string }[];
  categories: { id: string; name: string }[];
  whatsappNumber: string;
}

type Outcome =
  | { status: 'OK'; productLabel: string; source: 'TEXT' | 'URL'; classification: HsClassification; categoryNames: string[]; result: ShipCheckResult; notices: PublicNotice[] }
  | { status: 'NEED_PRODUCT_NAME'; notices: PublicNotice[] }
  | { status: 'UNAVAILABLE'; reason: string; notices: PublicNotice[] };

type Selection = { key: string; result: ShipCheckResult; categoryNames: string[]; chosenCategory?: string; hsCode: string };
type View =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; productLabel: string; classification: HsClassification; notices: PublicNotice[]; current: Selection; cache: Record<string, Selection> }
  | { kind: 'needName'; notices: PublicNotice[] }
  | { kind: 'unavailable'; notices: PublicNotice[] }
  | { kind: 'error'; message: string };

const FALLBACK_WHATSAPP = '917994972262';

/** "Can I ship this?" — public, mobile-first. All rules and AI calls run on the server. */
export function ShipChecker() {
  const params = useSearchParams();
  const captcha = useCaptcha('ship_check');
  const [options, setOptions] = useState<Options>();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [destination, setDestination] = useState((params.get('country') ?? '').toUpperCase());
  const [quantity, setQuantity] = useState('');
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [errors, setErrors] = useState<{ query?: string; destination?: string; quantity?: string }>({});
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const whatsapp = options?.whatsappNumber ?? FALLBACK_WHATSAPP;
  const qtyCheck = checkQuantity(quantity);
  const qty = qtyCheck.ok ? qtyCheck.value : undefined;

  useEffect(() => {
    api<Options>('/public/ship-check/options', { realm: 'public' }).then(setOptions).catch(() => setOptions({ countries: [], categories: [], whatsappNumber: FALLBACK_WHATSAPP }));
  }, []);
  useEffect(() => {
    if (view.kind !== 'idle' && view.kind !== 'loading') resultRef.current?.focus();
  }, [view.kind]);

  async function run(q: string) {
    // type=number hides text it cannot read (badInput), so ask the field itself as well as the value.
    const qtyField = document.querySelector<HTMLInputElement>('input[name="quantity"]');
    const qtyResult = checkQuantity(quantity, !!qtyField?.validity.badInput);
    const next = {
      query: q.trim() ? undefined : t('site.shipCheck.emptyError'),
      destination: destination ? undefined : t('site.shipCheck.countryError'),
      quantity: qtyResult.ok ? undefined : t(qtyResult.reason === 'tooMany' ? 'site.shipCheck.quantityTooMany' : 'site.shipCheck.quantityError'),
    };
    setErrors(next);
    if (next.query || next.destination || next.quantity) {
      // Block the request and put the focus on the first field to fix.
      (next.query ? inputRef.current : next.destination ? document.querySelector<HTMLElement>('select') : qtyField)?.focus();
      return;
    }
    setView({ kind: 'loading' });
    try {
      const out = await api<Outcome>('/public/ship-check/classify', { realm: 'public', body: { query: q, destination, quantity: qty, captchaToken: captcha.token() } });
      if (out.status === 'OK') {
        const current: Selection = { key: `hs:${out.classification.hsCode}`, result: out.result, categoryNames: out.categoryNames, hsCode: out.classification.hsCode };
        setView({ kind: 'done', productLabel: out.productLabel, classification: out.classification, notices: out.notices, current, cache: { [current.key]: current } });
        track('ship_check_result', { destination, status: out.result.status, confidence: out.classification.confidence, source: out.source });
      } else if (out.status === 'NEED_PRODUCT_NAME') {
        setView({ kind: 'needName', notices: out.notices });
        setQuery('');
        inputRef.current?.focus();
      } else setView({ kind: 'unavailable', notices: out.notices });
    } catch (err) {
      // The API asks for a bot check but this build has no Turnstile site key, so there is nothing the visitor could
      // complete: say the checker is unavailable instead of asking them to tick a box that is not on the page.
      const noWidget = err instanceof ApiError && err.code === 'CAPTCHA_FAILED' && !env.turnstileSiteKey;
      setView({ kind: 'error', message: noWidget ? t('site.shipCheck.checkUnavailable') : err instanceof ApiError && (err.status === 429 || err.status === 400 || err.status === 503) ? err.message : t('site.shipCheck.error') });
    } finally {
      captcha.reset();
    }
  }

  async function select(key: string, body: { hsCode?: string; category?: string }, hsCode: string) {
    if (view.kind !== 'done') return;
    if (view.cache[key]) return setView({ ...view, current: view.cache[key]! });
    setBusy(true);
    try {
      const res = await api<{ result: ShipCheckResult; categoryNames: string[] }>('/public/ship-check/check', { realm: 'public', body: { ...body, destination, quantity: qty, productLabel: view.productLabel } });
      const sel: Selection = { key, result: res.result, categoryNames: res.categoryNames, chosenCategory: body.category, hsCode };
      setView({ ...view, current: sel, cache: { ...view.cache, [key]: sel } });
    } catch (err) {
      setView({ kind: 'error', message: err instanceof ApiError && err.status === 429 ? err.message : t('site.shipCheck.error') });
    } finally {
      setBusy(false);
    }
  }

  const loading = view.kind === 'loading';
  const notices = 'notices' in view ? view.notices : [];
  return (
    <div className="mx-auto grid max-w-3xl gap-6 px-4 pb-16 sm:px-6">
      <form onSubmit={(e) => { e.preventDefault(); void run(query); }} noValidate className="rounded-3xl border border-line bg-white p-5 shadow-card sm:p-7" aria-busy={loading || undefined}>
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
          error={errors.query}
          className="text-base"
        />
        {view.kind === 'needName' && <div className="mt-3"><Alert tone="warning">{t('site.shipCheck.needProductName')}</Alert></div>}
        <div className="mt-4 grid grid-cols-[1fr_6.5rem] gap-3">
          <Select label={t('site.shipCheck.destination')} value={destination} onChange={(e) => setDestination(e.target.value)} error={errors.destination}>
            <option value="">{t('site.shipCheck.chooseCountry')}</option>
            {options?.countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </Select>
          <Input
            name="quantity"
            label={t('site.shipCheck.quantity')}
            type="number"
            min={1}
            max={10000}
            step={1}
            inputMode="numeric"
            value={quantity}
            onChange={(e) => { setQuantity(e.target.value); setErrors((s) => (s.quantity ? { ...s, quantity: undefined } : s)); }}
            aria-invalid={errors.quantity ? true : undefined}
            aria-describedby={errors.quantity ? 'quantity-error quantity-hint' : 'quantity-hint'}
            optional
          />
        </div>
        {/* Shown under both fields (the quantity column is narrow); the input points at it with aria-describedby. */}
        {errors.quantity && <p id="quantity-error" role="alert" className="mt-1 text-sm font-semibold text-earth-clay" data-testid="quantity-error">{errors.quantity}</p>}
        <p id="quantity-hint" className="mt-1 text-xs text-muted">{t('site.shipCheck.quantityHint')}</p>
        {captcha.element}
        <Button type="submit" loading={loading} className="mt-4 w-full px-7 py-3 text-base sm:w-auto">
          {loading ? t('site.shipCheck.checking') : t('site.shipCheck.submit')}
        </Button>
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
              {messages<string[]>('site.shipCheck.steps').map((s) => <li key={s} className="flex items-center gap-3 text-charcoal-800"><Spinner small /> {s}</li>)}
            </ol>
          </div>
        )}
        <NoticeBanner notices={notices} />
        {view.kind === 'done' && (
          <>
            <CategoryPanel
              classification={view.classification}
              categoryNames={view.current.categoryNames}
              selected={view.current.hsCode}
              chosenCategory={view.current.chosenCategory}
              categories={options?.categories ?? []}
              busy={busy}
              onPickCode={(s: HsSuggestion) => select(s.hsCode === view.classification.hsCode ? `hs:${s.hsCode}` : `alt:${s.hsCode}`, { hsCode: s.hsCode }, s.hsCode)}
              onPickCategory={(id) => select(`cat:${id}`, { hsCode: view.current.hsCode, category: id }, view.current.hsCode)}
            />
            <ResultPanel result={view.current.result} product={view.productLabel} category={view.current.categoryNames.join(' / ') || view.classification.description} whatsappNumber={whatsapp} />
            <button type="button" onClick={() => { setView({ kind: 'idle' }); setQuery(''); inputRef.current?.focus(); }} className="justify-self-start text-sm font-semibold text-navy-800 underline">
              {t('site.shipCheck.again')}
            </button>
          </>
        )}
        {(view.kind === 'unavailable' || view.kind === 'error') && (
          <div className="rounded-3xl border-2 border-navy-300 bg-white p-5 sm:p-7" role="alert" data-testid="ship-check-fallback">
            <p className="flex items-start gap-3 text-charcoal-900">
              <LineIcon d={ICON.info} className="mt-0.5 h-5 w-5 shrink-0 text-navy-800" />
              {view.kind === 'unavailable' ? t('site.shipCheck.unavailable') : view.message}
            </p>
            <p className="mt-4 text-sm text-muted">{t('site.shipCheck.disclaimer')}</p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <WhatsAppButton number={whatsapp} product={query} quantity={qty} destination={destination || undefined} status="needs_review" className="w-full sm:w-auto" />
              <EmailUsButton product={query} quantity={qty} destination={destination || undefined} status="needs_review" className="w-full sm:w-auto" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
