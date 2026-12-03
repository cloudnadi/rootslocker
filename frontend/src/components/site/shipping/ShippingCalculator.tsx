'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BOX_PRESETS,
  CURRENCIES,
  estimateShipment,
  allInTotal,
  serviceFeeInr,
  CALCULATOR_SERVICES,
  type CalculatorServiceMode,
  type ServiceFeeRules,
  getCountry,
  SUPPORTED_DESTINATION_CODES,
  groupDestinations,
  ORIGIN_DEFAULTS,
  approxFromInr,
  formatMoney,
  PARCEL_CONTENTS,
  POSTCODE_OPTIONAL,
  validateShipmentInput,
  WEIGHT_STEP_KG,
  WEIGHT_PRESETS_KG,
  type ParcelContents,
  type BillingWeights,
  type ServiceEstimate,
  type ShipmentEstimateInput,
} from '@rootslocker/shared';
import { Alert, Button, Checkbox, Input, Select } from '@/components/ui';
import { t } from '@/i18n';
import { track } from '@/lib/analytics';
import { env } from '@/lib/env';
import { usePublicConfig } from '@/lib/public-config';
import { inrWhole } from '@/lib/format';
import { useDisplayCurrency } from '@/lib/display-currency';
import { ChoiceGroup } from '../ChoiceGroup';
import { QuoteRequestForm } from './QuoteRequestForm';
import { ShippingResultCard, type MoneyView } from './ShippingResultCard';

type Weight = `${(typeof WEIGHT_PRESETS_KG)[number]}` | 'other';
type Service = ShipmentEstimateInput['service'];

interface FormState {
  country: string;
  postcode: string;
  weight: Weight;
  customKg: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  /** The customer chose Custom size, so that choice stays selected while the fields are empty. */
  customBox: boolean;
  service: Service;
  /** How the customer buys: ship their own purchases, or use Personal Shopper (adds a product value). */
  mode: CalculatorServiceMode;
  productValue: string;
  /** The customer lives in India: GST applies. Otherwise our fees and the shipping charge are exports without GST. */
  customerInIndia: boolean;
  contents: ParcelContents;
  valueAmount: string;
  valueCurrency: string;
}

const EMPTY: Omit<FormState, 'country'> = {
  postcode: '',
  weight: `${WEIGHT_PRESETS_KG[0]}` as Weight,
  customKg: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
  customBox: false,
  service: 'COMPARE',
  mode: 'OWN_PURCHASES',
  productValue: '',
  customerInIndia: false,
  contents: 'GENERAL',
  valueAmount: '',
  valueCurrency: 'INR',
};

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

/** Converts the form into engine input; partial dimensions are reported as errors, not ignored. */
function toInput(s: FormState): { input: Partial<ShipmentEstimateInput>; dimsPartial: boolean } {
  const dims = [num(s.lengthCm), num(s.widthCm), num(s.heightCm)];
  const anyDim = dims.some((d) => d !== undefined);
  const allDims = dims.every((d) => d !== undefined);
  const value = num(s.valueAmount);
  return {
    dimsPartial: anyDim && !allDims,
    input: {
      destinationCountry: s.country || undefined,
      destinationPostcode: s.postcode.trim() || undefined,
      actualWeightKg: s.weight === 'other' ? num(s.customKg) ?? NaN : Number(s.weight),
      dimensionsCm: anyDim ? { lengthCm: dims[0] ?? NaN, widthCm: dims[1] ?? NaN, heightCm: dims[2] ?? NaN } : undefined,
      contents: s.contents,
      service: s.service,
      shipmentValue: value !== undefined ? { amount: value, currency: s.valueCurrency } : undefined,
    },
  };
}

/** "Volumetric 5.25 kg → billed as 5.5 kg (carriers bill in 0.5 kg steps)." — the billing arithmetic in words. */
function roundingNote(b: BillingWeights, services: ServiceEstimate[]): string {
  // Services can bill in different steps (FedEx 0.5 kg, India Post whole kilos): then the note compares the weights, and each result shows its own billed weight.
  // Every card that shows a billed weight counts, a "Quote required" one too: otherwise the note could say "billed as 0.5 kg" above a card saying "Billed weight: 1 kg".
  const shown = services.filter((s) => s.chargeableWeightKg !== undefined);
  const priced = shown.filter((s) => s.estimateType !== 'quote_required');
  const billed = new Set(shown.map((s) => `${s.chargeableWeightKg}/${s.weightStepKg}`));
  if (billed.size > 1) return t(b.volumetricKg !== undefined && b.volumetricKg > b.actualKg ? 'site.calc.roundingMixedVol' : 'site.calc.roundingMixedActual', { actual: b.actualKg, vol: b.volumetricKg ?? '' });
  // When only one service has a price, describe its billing (not that of a service that needs a quote).
  const basis = priced[0];
  const vars = { actual: b.actualKg, vol: b.volumetricKg ?? '', billed: basis?.chargeableWeightKg ?? b.chargeableKg, step: basis?.weightStepKg ?? b.stepKg };
  if (b.volumetricKg !== undefined && b.volumetricKg > b.actualKg) return t('site.calc.rounding', vars);
  return t(b.volumetricKg !== undefined ? 'site.calc.roundingActualVol' : 'site.calc.roundingActual', vars);
}

/** The lowest total across the services that have a price, in INR and (when we can) the visitor's currency. */
function fromAmount(services: ServiceEstimate[], money: MoneyView): string | undefined {
  const totals = services.flatMap((s) => (s.estimateType !== 'quote_required' && s.totalBeforeTaxesInr !== undefined ? [s.totalBeforeTaxesInr] : []));
  if (!totals.length) return undefined;
  const low = Math.min(...totals);
  const other = money.currency ? approxFromInr(low, money.currency, money.rates) : undefined;
  return other ? formatMoney(other) : inrWhole(low);
}

export function ShippingCalculator() {
  const params = useSearchParams();
  const preset = params.get('country')?.toUpperCase() ?? '';
  // ?region=eu (the home page's Europe tile) lists only the European Union countries.
  const europeOnly = params.get('region')?.toLowerCase() === 'eu';
  const initialCountry = preset && preset !== 'IN' && getCountry(preset) ? preset : '';
  // ?weight= and ?service= (from a "Request a quote" link) fill the shipment in, so the quote form starts with it.
  const weightParam = params.get('weight') ?? '';
  const weightKg = Number(weightParam);
  const serviceParam = params.get('service')?.toUpperCase();
  const initialService: Service = serviceParam === 'ECONOMY' || serviceParam === 'EXPRESS' ? serviceParam : EMPTY.service;
  const initialWeight: Pick<FormState, 'weight' | 'customKg'> =
    weightParam && weightKg > 0 && weightKg <= 70
      ? (WEIGHT_PRESETS_KG as readonly number[]).includes(weightKg) ? { weight: `${weightKg}` as Weight, customKg: '' } : { weight: 'other', customKg: `${weightKg}` }
      : { weight: EMPTY.weight, customKg: EMPTY.customKg };
  const [state, setState] = useState<FormState>({ ...EMPTY, ...initialWeight, service: initialService, country: initialCountry });
  const [submitted, setSubmitted] = useState(false);
  // An empty "Other" weight shows no error until the visitor submits again or types something (not the moment they choose "Other").
  const [customAttempted, setCustomAttempted] = useState(false);
  // "More options" starts closed unless a link asked for a particular service.
  const [moreOpen, setMoreOpen] = useState(initialService !== 'COMPARE');
  const { config } = usePublicConfig();
  // Destinations are the shared destination list (shared/src/destinations.ts), the same everywhere.
  const destinations = useMemo(() => {
    const g = groupDestinations(SUPPORTED_DESTINATION_CODES);
    return europeOnly ? { europe: g.europe, other: [] } : g;
  }, [europeOnly]);
  const formTop = useRef<HTMLHeadingElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const [quoteNote, setQuoteNote] = useState(() => (serviceParam === 'ECONOMY' || serviceParam === 'EXPRESS' ? t('site.quote.prefillNoRate', { service: t(`site.plans.${serviceParam.toLowerCase()}.name`).toLowerCase() }) : ''));
  const quoteRef = useRef<HTMLHeadingElement>(null);

  // Arriving on /shipping-calculator/#quote (a "Request a quote" link) lands on the quote form, not the top of the page.
  useEffect(() => {
    if (window.location.hash !== '#quote') return;
    const id = window.setTimeout(() => quoteRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' }), 100);
    return () => window.clearTimeout(id);
  }, []);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setState((s) => ({ ...s, [k]: v }));
  const { input, dimsPartial } = toInput(state);
  const issues = validateShipmentInput(input);
  const err: Record<string, string> = {};
  for (const i of issues) err[i.field] ??= t(`site.calc.errors.${i.code}`);
  if (dimsPartial) for (const k of ['lengthCm', 'widthCm', 'heightCm'] as const) if (state[k].trim() === '') err[k] ??= t('site.calc.errors.required');
  const valid = issues.length === 0 && !dimsPartial;
  const show = (field: string) => (submitted ? err[field] : undefined);

  const handling = { pct: config.shippingHandlingFeePct, minInr: config.shippingHandlingFeeMinInr };
  const feeRules: ServiceFeeRules = { forwardingFeeInr: config.packagingFeeInr, forwardingFeeByCarrier: Object.fromEntries(config.carriers.flatMap((c) => (c.forwardingFeeInr !== undefined ? [[c.code, c.forwardingFeeInr]] : []))), personalShoppingFeePct: config.personalShoppingFeePct, minimumServiceFeeInr: config.minimumServiceFeeInr, feeGstPct: config.feeGstPct, gstOn: state.customerInIndia ? config.gstApplyTo : { serviceCharges: false, carrierCharges: false } };
  const productValueRupees = num(state.productValue);
  const productValueInr = productValueRupees !== undefined && Number.isFinite(productValueRupees) && productValueRupees >= 0 ? Math.round(productValueRupees * 100) : undefined;
  // The second currency is the one picked in the header, like every other page (INR there = rupees only).
  const { currency: headerCurrency } = useDisplayCurrency();
  const money: MoneyView = { currency: headerCurrency === 'INR' ? undefined : headerCurrency, rates: config.exchangeRates };
  const result = useMemo(
    () => (valid ? estimateShipment(input as ShipmentEstimateInput, { stage: env.stage, handlingFee: handling, carriers: config.carriers }) : null),
    // Recalculate whenever any input or the configuration changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(input), valid, config],
  );

  // Which standard box matches the typed dimensions ('' = none chosen, CUSTOM = own numbers).
  const matchingBox = BOX_PRESETS.find((b) => state.lengthCm === `${b.lengthCm}` && state.widthCm === `${b.widthCm}` && state.heightCm === `${b.heightCm}`);
  const boxChoice = matchingBox ? matchingBox.id : state.customBox || state.lengthCm || state.widthCm || state.heightCm ? 'CUSTOM' : '';
  function pickBox(id: string) {
    const b = BOX_PRESETS.find((x) => x.id === id);
    setState((s) => (b ? { ...s, customBox: false, lengthCm: `${b.lengthCm}`, widthCm: `${b.widthCm}`, heightCm: `${b.heightCm}` } : { ...s, customBox: true, lengthCm: '', widthCm: '', heightCm: '' }));
  }

  const country = getCountry(state.country);
  // One label for every country (never "Postcode" in one place and "Postal code" in another).
  const postcodeLabel = t('site.calc.postalCode');
  const postcodeOptional = !!country && POSTCODE_OPTIONAL.has(country.code);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    setSubmitted(true);
    setCustomAttempted(true);
    if (valid && result) {
      track('calculator_estimate', { destination: state.country, service: state.service, types: result.services.map((s) => s.estimateType).join(',') });
      // Bring the result into view and move focus to its heading (also tells screen-reader users it is there).
      requestAnimationFrame(() => {
        resultsHeading.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
        resultsHeading.current?.focus({ preventScroll: true });
      });
    } else {
      // The error summary sits under the form; take the customer to the first field that needs fixing instead.
      if (err.destinationPostcode || err.shipmentValue) setMoreOpen(true);
      requestAnimationFrame(() => {
        const first = form.querySelector<HTMLElement>('[aria-invalid="true"]');
        first?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
        first?.focus({ preventScroll: true });
      });
    }
  }

  function reset() {
    setState({ ...EMPTY, country: '' });
    setSubmitted(false);
    formTop.current?.focus();
  }

  /** Scrolls back to the form; with a field name, focuses that field so the customer can fill it in at once. */
  const editShipment = (field?: string) => {
    if (field === 'destinationPostcode') {
      // The postcode sits under "More options": open it, then focus once it is on screen.
      setMoreOpen(true);
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>('[data-field="destinationPostcode"]');
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.focus();
      });
      return;
    }
    const target = field ? document.querySelector<HTMLElement>(`[data-field="${field}"]`) : null;
    (target ?? formTop.current)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (target ?? formTop.current)?.focus();
  };
  /** Scrolls to the quote form. For a service we have no price for, the form's notes start with a request for one. */
  const toQuote = (s?: ServiceEstimate) => {
    setQuoteNote(s && s.estimateType === 'quote_required' ? t('site.quote.prefillNoRate', { service: t(`site.plans.${s.serviceType.toLowerCase()}.name`).toLowerCase() }) : '');
    quoteRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    quoteRef.current?.focus();
  };

  return (
    <div className={`mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:items-start ${submitted && result ? 'pb-28 md:pb-20' : 'pb-20'}`}>
      {/* ---- Inputs ---- */}
      <section className="rounded-3xl border border-line bg-white p-5 sm:p-8" aria-labelledby="calc-form-title">
        <h2 id="calc-form-title" ref={formTop} tabIndex={-1} className="scroll-mt-24 font-display text-2xl font-semibold text-navy-900 focus:outline-none">
          {t('site.calc.formTitle')}
        </h2>
        <form onSubmit={onSubmit} noValidate className="mt-6 space-y-8">
          <div data-testid="origin">
            <p className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.calc.originHeading')}</p>
            <p className="mt-2 text-lg font-semibold text-navy-900">{t('site.calc.originStatic', { region: ORIGIN_DEFAULTS.region })}</p>
            <p className="mt-1 text-xs text-muted">{t('site.calc.originNote')}</p>
          </div>

          <fieldset className="space-y-4">
            <legend className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.calc.destination')}</legend>
            <div className="grid gap-4">
              <Select
                label={t('site.calc.destinationCountry')}
                value={state.country}
                onChange={(e) => set('country', e.target.value)}
                required
                error={show('destinationCountry')}
                // Arriving from the home page's Europe tile: focus the list and say what to do.
                autoFocus={europeOnly}
                hint={europeOnly && !state.country ? <span data-testid="eu-hint">{t('site.calc.chooseEu')} <a className="underline" href="/shipping-calculator/">{t('site.calc.allDestinations')}</a></span> : undefined}
              >
                <option value="">{europeOnly ? t('site.calc.chooseEu') : t('site.calc.choose')}</option>
                {destinations.europe.length > 0 && (
                  <optgroup label={t('site.calc.destinationEurope', { count: destinations.europe.length })}>
                    {destinations.europe.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </optgroup>
                )}
                {destinations.other.length > 0 && (
                  <optgroup label={t('site.calc.destinationOther')}>
                    {destinations.other.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </optgroup>
                )}
              </Select>
            </div>
          </fieldset>

          <div className="space-y-4">
            <ChoiceGroup<Weight>
              legend={t('site.calc.weight')}
              name="weight"
              value={state.weight}
              onChange={(v) => {
                if (v === 'other') setCustomAttempted(false);
                set('weight', v);
              }}
              options={[...WEIGHT_PRESETS_KG.map((w) => ({ value: `${w}` as Weight, label: `${w} kg` })), { value: 'other', label: t('site.calc.weightOther') }]}
              error={state.weight !== 'other' ? show('actualWeightKg') : undefined}
            />
            {state.weight === 'other' && (
              <div className="max-w-xs">
                <Input label={t('site.calc.weightCustom')} type="number" inputMode="decimal" min={WEIGHT_STEP_KG} max="70" step={WEIGHT_STEP_KG} value={state.customKg} onChange={(e) => set('customKg', e.target.value)} error={customAttempted || state.customKg.trim() !== '' ? show('actualWeightKg') : undefined} required />
              </div>
            )}
          </div>

          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-charcoal-900">{t('site.calc.dimensions')}</legend>
            <p className="text-xs text-muted">{t('site.calc.dimensionsHint')}</p>
            <ChoiceGroup<string>
              legend={t('site.calc.boxSize')}
              name="box"
              value={boxChoice}
              onChange={pickBox}
              hint={t('site.calc.boxSizeHint')}
              options={[
                ...BOX_PRESETS.map((b) => ({ value: b.id as string, label: `${t(`site.calc.boxOptions.${b.id}`)} · ${b.lengthCm}×${b.widthCm}×${b.heightCm}` })),
                { value: 'CUSTOM', label: t('site.calc.boxCustom') },
              ]}
            />
            <div className="grid grid-cols-3 gap-3">
              {(['lengthCm', 'widthCm', 'heightCm'] as const).map((k) => (
                <Input
                  key={k}
                  data-field={k}
                  label={t(`site.calc.${k.replace('Cm', '')}`)}
                  type="number"
                  inputMode="decimal"
                  min="1"
                  max="300"
                  step="1"
                  value={state[k]}
                  onChange={(e) => set(k, e.target.value)}
                  error={show(k)}
                />
              ))}
            </div>
          </fieldset>





          {/* Country, weight and box size are all an estimate needs; the rest is here, and in the quote form. */}
          <details className="group rounded-2xl border border-line bg-mist-50 p-4" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="more-options">
            <summary className="cursor-pointer text-sm font-semibold text-navy-800">{t('site.calc.moreOptions')}</summary>
            <p className="mt-1 text-xs text-muted">{t('site.calc.moreOptionsHint')}</p>
            <div className="mt-5 space-y-8">
              <Input
                data-field="destinationPostcode"
                label={postcodeLabel}
                value={state.postcode}
                onChange={(e) => set('postcode', e.target.value)}
                autoComplete="postal-code"
                maxLength={20}
                optional
                hint={postcodeOptional ? t('site.calc.postcodeNone') : t('site.calc.postcodeHint')}
                error={show('destinationPostcode')}
              />

              <ChoiceGroup<Service>
                legend={t('site.calc.service')}
                name="service"
                value={state.service}
                onChange={(v) => set('service', v)}
                options={(['ECONOMY', 'EXPRESS', 'COMPARE'] as const).map((v) => ({ value: v, label: t(`site.calc.serviceOptions.${v}`) }))}
              />

              <div className="space-y-3" data-testid="service-mode">
                <ChoiceGroup<CalculatorServiceMode>
                  legend={t('site.calc.whichService')}
                  name="mode"
                  value={state.mode}
                  onChange={(v) => set('mode', v)}
                  options={CALCULATOR_SERVICES.map((v) => ({ value: v, label: t(`site.calc.serviceMode.${v}`) }))}
                />
                <p className="text-xs text-muted">
                  {state.mode === 'OWN_PURCHASES'
                    ? t('site.calc.serviceModeHint.OWN_PURCHASES', { fee: inrWhole(serviceFeeInr('OWN_PURCHASES', feeRules)) })
                    : t('site.calc.serviceModeHint.PERSONAL_SHOPPER', { pct: config.personalShoppingFeePct, min: inrWhole(config.minimumServiceFeeInr), fee: inrWhole(serviceFeeInr('OWN_PURCHASES', feeRules)) })}
                </p>
                {state.mode === 'PERSONAL_SHOPPER' && (
                  <Input label={t('site.calc.productValue')} type="number" inputMode="decimal" min="0" step="1" value={state.productValue} onChange={(e) => set('productValue', e.target.value)} hint={t('site.calc.productValueHint')} optional />
                )}
              </div>
              {config.feeGstPct > 0 && (
                <div data-testid="customer-in-india">
                  <Checkbox label={t('site.calc.customerInIndia', { pct: config.feeGstPct })} checked={state.customerInIndia} onChange={(e) => set('customerInIndia', e.target.checked)} />
                  <p className="mt-1 text-xs text-muted">{t('site.calc.customerInIndiaHint')}</p>
                </div>
              )}

              <div className="space-y-3">
                <Select label={t('site.calc.contents')} value={state.contents} onChange={(e) => set('contents', e.target.value as ParcelContents)}>
                  {PARCEL_CONTENTS.map((c) => <option key={c} value={c}>{t(`site.calc.contentsOptions.${c}`)}</option>)}
                </Select>
                <p className="rounded-xl border-l-4 border-accent-500 bg-mist-100 p-3 text-xs text-charcoal-800" role="note">{t('site.calc.contentsCaution')}</p>
              </div>

              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-charcoal-900">{t('site.calc.value')}</legend>
                <div className="grid grid-cols-[1fr_auto] gap-3">
                  <Input label={t('site.calc.valueAmount')} type="number" inputMode="decimal" min="0" step="1" value={state.valueAmount} onChange={(e) => set('valueAmount', e.target.value)} error={show('shipmentValue')} optional />
                  <Select label={t('site.calc.valueCurrency')} value={state.valueCurrency} onChange={(e) => set('valueCurrency', e.target.value)}>
                    {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                  </Select>
                </div>
                <p className="text-xs text-muted">{t('site.calc.valueHint')}</p>
              </fieldset>

            </div>
          </details>

          {submitted && !valid && !(state.weight === 'other' && !customAttempted && state.customKg.trim() === '') && <Alert tone="error">{t('site.calc.fixErrors')}</Alert>}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="submit" className="px-7 py-3 text-base">{t('site.calc.estimate')}</Button>
            <Button type="button" variant="secondary" onClick={reset} className="px-7 py-3">{t('site.calc.reset')}</Button>
          </div>
        </form>
      </section>

      {/* ---- Results + quote request ---- */}
      <div className="space-y-6">
        <section ref={resultsRef} tabIndex={-1} aria-labelledby="calc-results-title" aria-live="polite" className="space-y-4 focus:outline-none" data-testid="calc-results">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="calc-results-title" ref={resultsHeading} tabIndex={-1} className="scroll-mt-24 font-display text-2xl font-semibold text-navy-900 focus:outline-none">{t('site.calc.resultsTitle')}</h2>
            {submitted && result && (
              <button type="button" onClick={() => editShipment()} className="text-sm font-semibold text-navy-800 underline underline-offset-2">{t('site.calc.change')}</button>
            )}
          </div>
          {!submitted || !result ? (
            <p className="rounded-3xl border border-dashed border-line bg-mist-50 p-6 text-muted">{t('site.calc.resultsEmpty')}</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-3 rounded-3xl bg-navy-900 p-5 text-mist-100 sm:grid-cols-3">
                <div className="col-span-2 sm:col-span-3">
                  <dt className="sr-only">{t('site.calc.destination')}</dt>
                  <dd className="font-semibold text-mist-50">{t('site.calc.summary', { weight: result.actualWeightKg, country: country?.name ?? '' })}</dd>
                </div>
                <div>
                  <dt className="text-xs text-mist-300">{t('site.calc.actualWeight')}</dt>
                  <dd className="font-semibold">{result.actualWeightKg} kg</dd>
                </div>
                {result.volumeCm3 !== undefined && (
                  <div>
                    <dt className="text-xs text-mist-300">{t('site.calc.volume')}</dt>
                    <dd className="font-semibold">{result.volumeCm3.toLocaleString('en-IN')} cm³</dd>
                  </div>
                )}
                <p className="col-span-2 text-xs text-mist-300 sm:col-span-3" data-testid="volumetric-formula">{t('site.calc.volumetricFormula', { divisor: result.billing.divisor.toLocaleString('en-IN') })}</p>
                <p className="col-span-2 text-sm font-semibold text-mist-50 sm:col-span-3" data-testid="rounding-note">{roundingNote(result.billing, result.services)}</p>
                <p className="col-span-2 text-xs text-mist-300 sm:col-span-3">{t('site.calc.chargeableUnconfirmed')}</p>
              </dl>
              {result.reviewReasons.map((r) => (
                <Alert key={r} tone="warning">{t(`site.calc.review.${r.replace('.', '_')}`)}</Alert>
              ))}
              {result.services.map((s) => (
                <ShippingResultCard key={s.serviceType} s={s} handling={handling} money={money} onRequestQuote={toQuote} allIn={allInTotal(s, state.mode, feeRules, productValueInr)} gstExport={config.feeGstPct > 0 && !state.customerInIndia} />
              ))}
            </>
          )}
        </section>

        <section id="quote" aria-labelledby="quote-title" className="scroll-mt-24 rounded-3xl border border-line bg-white p-5 sm:p-8">
          <h2 id="quote-title" ref={quoteRef} tabIndex={-1} className="scroll-mt-24 font-display text-2xl font-semibold text-navy-900 focus:outline-none">
            {t('site.quote.title')}
          </h2>
          <div className="mt-4">
            <QuoteRequestForm shipment={input} onEditShipment={editShipment} defaultNotes={quoteNote} />
          </div>
        </section>
      </div>

      {/* Phone-width summary: stays on screen while the form and quote request are scrolled. */}
      {submitted && result && (
        <div role="region" aria-label={t('site.calc.stickyLabel')} data-testid="sticky-summary" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-navy-900 px-4 py-3 text-mist-50 shadow-[0_-4px_16px_rgba(0,0,0,0.15)] md:hidden">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold">
              {(() => {
                const amount = fromAmount(result.services, money);
                const vars = { weight: result.actualWeightKg, country: country?.name ?? '', amount: amount ?? '' };
                return amount ? t('site.calc.stickyFrom', vars) : t('site.calc.stickyQuote', vars);
              })()}
            </p>
            <button
              type="button"
              onClick={() => resultsHeading.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })}
              className="shrink-0 rounded-full bg-accent-400 px-4 py-2 text-sm font-bold text-navy-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {t('site.calc.stickyView')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
