'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import {
  calculateQuotation,
  estimateShipment,
  estimateLabel,
  forwardingFeeFor,
  fromPrice,
  gstShippingScope,
  shippingHandlingPctText,
  carrierHandlingRule,
  FEATURED_DESTINATIONS,
  getCountry,
  shippingHandlingFee,
  wholeRupees,
  OPTIONAL_SERVICE_KEYS,
  OPTIONAL_SERVICE_TOPIC,
  WEIGHT_PRESETS_KG,
  type ServiceEstimate,
} from '@rootslocker/shared';
import { Badge, LinkButton, ScrollableTable, cx } from '@/components/ui';
import { messages, t } from '@/i18n';
import { env } from '@/lib/env';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';
import { date, inrShort } from '@/lib/format';
import { usePublicConfig, type PublicConfig } from '@/lib/public-config';
import { transitLabel } from '@/lib/transit';
import { Approx, CurrencyControl, CurrencyNote } from './Approx';
import { SiteSection } from './Landing';

function Bullets({ items, tone = 'accent' }: { items: string[]; tone?: 'accent' | 'muted' }) {
  return (
    <ul className="space-y-2 text-sm leading-relaxed text-charcoal-800">
      {items.map((i) => (
        <li key={i} className="flex gap-2.5">
          <span aria-hidden="true" className={cx('mt-2 h-1.5 w-1.5 shrink-0 rounded-full', tone === 'accent' ? 'bg-accent-500' : 'bg-charcoal-500')} />
          {i}
        </li>
      ))}
    </ul>
  );
}

function PlanCard({ id, name, summary, price, unit, featured, cta, children }: { id: string; name: string; summary: string; price: ReactNode; unit: ReactNode; featured?: boolean; cta?: { href: string; label: string }; children: ReactNode }) {
  return (
    <article id={id} aria-labelledby={`${id}-name`} className={cx('flex scroll-mt-24 flex-col rounded-3xl border p-6 sm:p-8', featured ? 'border-navy-800 bg-white shadow-card' : 'border-line bg-white')}>
      <h3 id={`${id}-name`} className="font-display text-2xl font-semibold text-navy-900">{name}</h3>
      <p className="mt-2 text-sm text-muted">{summary}</p>
      <p className="mt-6 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-display text-4xl font-semibold text-navy-900">{price}</span>
        <span className="text-sm text-muted">{unit}</span>
      </p>
      <div className="mt-6 flex-1 space-y-6">{children}</div>
      {cta && <LinkButton href={cta.href} className="mt-8 w-full justify-center py-3">{cta.label}</LinkButton>}
    </article>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <h4 className="mb-3 text-xs font-bold uppercase tracking-widest text-accent-700">{children}</h4>;
}

function Plans({ c }: { c: PublicConfig }) {
  const signedIn = useCustomerSession().state === 'in';
  const exampleProducts = 500000;
  const example = calculateQuotation({ productValueInr: exampleProducts, applyServiceFee: true }, { config: c });
  const exampleFee = example.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
  // The example is for a customer outside India (tax adviser, Dec 2026): the Personal Shopper fee and the forwarding fee
  // are exports without GST, and the product cost is a pure agent reimbursement. Customers in India are told in the note.
  const exampleGst = 0;
  const exampleTotal = exampleProducts + exampleFee + c.packagingFeeInr + exampleGst;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <PlanCard id="forwarding" name={t('site.plans.forwarding.name')} summary={t('site.plans.forwarding.summary')} price={<>{inrShort(c.packagingFeeInr)}<Approx paise={c.packagingFeeInr} /></>} unit={t('site.plans.perShipment')} featured cta={signedIn ? { href: '/account/locker/', label: t('site.plans.planCta.forwardingSignedIn') } : { href: '/register/', label: t('site.plans.planCta.forwarding') }}>
        <div>
          <Label>{t('site.plans.includesLabel')}</Label>
          <Bullets items={messages<string[]>('site.plans.forwarding.includes')} />
        </div>
        <div>
          <Label>{t('site.plans.separateLabel')}</Label>
          <Bullets items={messages<string[]>('site.plans.forwarding.separate')} tone="muted" />
        </div>
        <p className="rounded-2xl bg-mist-100 p-4 text-sm text-charcoal-800">
          {c.storagePolicyConfirmed
            ? t('site.plans.forwarding.storageConfirmed', { days: c.freeStorageDays, fee: inrShort(c.storageFeePerDayInr), month: inrShort(c.storageFeePerDayInr * 30) })
            : t('site.plans.forwarding.storagePending')}
        </p>
      </PlanCard>

      <PlanCard
        id="personal-shopper"
        name={t('site.plans.shopper.name')}
        summary={t('site.plans.shopper.summary')}
        price={`${c.personalShoppingFeePct}%`}
        unit={<>{t('site.plans.perOrderPct', { min: inrShort(c.minimumServiceFeeInr) })}<Approx paise={c.minimumServiceFeeInr} /></>}
        cta={{ href: '/personal-shopper/', label: t('site.plans.planCta.shopper') }}
      >
        <Bullets items={messages<string[]>('site.plans.shopper.steps')} />
        <figure className="rounded-2xl border border-dashed border-accent-500 bg-mist-100 p-4">
          <figcaption className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.plans.shopper.exampleTitle')}</figcaption>
          <dl className="mt-3 space-y-1.5 text-sm" data-testid="shopper-example">
            <div className="flex justify-between gap-4"><dt>{t('site.plans.shopper.exampleProducts')}</dt><dd className="font-semibold">{inrShort(exampleProducts)}<Approx paise={exampleProducts} /></dd></div>
            <div className="flex justify-between gap-4"><dt>{t('site.plans.shopper.exampleFee', { pct: c.personalShoppingFeePct })}</dt><dd className="font-semibold">{inrShort(exampleFee)}<Approx paise={exampleFee} /></dd></div>
            <div className="flex justify-between gap-4"><dt>{t('site.plans.shopper.exampleForwarding')}</dt><dd className="font-semibold">{inrShort(c.packagingFeeInr)}<Approx paise={c.packagingFeeInr} /></dd></div>
            {c.feeGstPct > 0 && <div className="flex justify-between gap-4"><dt>{t('site.plans.shopper.exampleGst')}</dt><dd className="font-semibold">{inrShort(exampleGst)}</dd></div>}
            <div className="flex justify-between gap-4 border-t border-line pt-1.5"><dt>{t('site.plans.shopper.exampleTotal')}</dt><dd className="font-bold text-navy-900">{inrShort(exampleTotal)}<Approx paise={exampleTotal} /></dd></div>
          </dl>
          <p className="mt-3 text-xs text-muted">{t('site.plans.shopper.exampleNote', { pct: c.feeGstPct })}</p>
        </figure>
        <p className="text-xs text-muted">{t('site.plans.shopper.policyNote')}</p>
      </PlanCard>

      <PlanCard id="concierge" name={t('site.plans.concierge.name')} summary={t('site.plans.concierge.summary')} price={<>{inrShort(c.conciergeFeeFromInr)}<Approx paise={c.conciergeFeeFromInr} /></>} unit={t('site.plans.fromPerRequest')} cta={{ href: '/contact/?topic=sourcing', label: t('site.plans.planCta.concierge') }}>
        <Bullets items={messages<string[]>('site.plans.concierge.points')} />
        <Badge tone={c.serviceAvailability.CONCIERGE === 'AVAILABLE' ? 'green' : 'accent'}>{t(`site.status.${c.serviceAvailability.CONCIERGE}`)}</Badge>
      </PlanCard>
    </div>
  );
}

function OptionalServices({ c }: { c: PublicConfig }) {
  const price = (key: (typeof OPTIONAL_SERVICE_KEYS)[number]): ReactNode => {
    if (key === 'GIFT_PACKAGING') return <>{t('site.plans.optional.GIFT_PACKAGING.price', { price: inrShort(c.giftPackagingFromInr) })}<Approx paise={c.giftPackagingFromInr} /></>;
    if (key === 'EXTRA_STORAGE') return c.storagePolicyConfirmed ? <>{t('site.plans.optional.EXTRA_STORAGE.price', { price: inrShort(c.storageFeePerDayInr) })}<Approx paise={c.storageFeePerDayInr} /></> : t('site.plans.optional.EXTRA_STORAGE.pricePending');
    return t(`site.plans.optional.${key}.price`);
  };
  const keys = OPTIONAL_SERVICE_KEYS.filter((k) => c.serviceAvailability[k] !== 'DISABLED');
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-white">
      {keys.map((k) => (
        <li key={k} className="grid gap-2 px-6 py-4 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-6">
          <span className="font-semibold text-charcoal-900">{t(`site.plans.optional.${k}.name`)}</span>
          <span className="text-sm text-muted">{price(k)}</span>
          {c.serviceAvailability[k] === 'ENQUIRE' ? (
            <Link
              href={`/contact/?topic=${OPTIONAL_SERVICE_TOPIC[k]}`}
              aria-label={t('site.plans.optionalCta', { service: t(`site.plans.optional.${k}.name`) })}
              className="inline-flex items-center justify-center rounded-full bg-accent-400 px-4 py-1.5 text-xs font-bold text-navy-950 transition hover:bg-accent-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800"
            >
              {t(`site.status.${c.serviceAvailability[k]}`)}
            </Link>
          ) : (
            <Badge tone={c.serviceAvailability[k] === 'AVAILABLE' ? 'green' : 'accent'}>{t(`site.status.${c.serviceAvailability[k]}`)}</Badge>
          )}
        </li>
      ))}
    </ul>
  );
}

/** What the forwarding & consolidation fee covers, so customers see what they get before the list of fees. */
function Included({ c }: { c: PublicConfig }) {
  const items = [...messages<string[]>('site.plans.included')];
  if (c.storagePolicyConfirmed) items.splice(2, 0, t('site.plans.includedStorage', { days: c.freeStorageDays }));
  return (
    <div>
      <ul className="grid gap-3 sm:grid-cols-2" data-testid="included-services">
        {items.map((i) => (
          <li key={i} className="flex gap-3 rounded-2xl border border-line bg-white p-4 text-sm text-charcoal-900">
            <span aria-hidden="true" className="font-bold text-[#34432A]">✓</span>
            {i}
          </li>
        ))}
      </ul>
      <LinkButton href="/shipping-calculator/" className="mt-8 px-7 py-3">{t('site.plans.includedCta')}</LinkButton>
    </div>
  );
}

/** Every fee RootsLocker charges, in one place, from the same configuration the quotation engine uses. */
function FeeTable({ c }: { c: PublicConfig }) {
  const gstScope = gstShippingScope(c.gstApplyTo);
  const rows: { key: string; amount: ReactNode; vars?: Record<string, string | number> }[] = [
    { key: 'forwarding', amount: <>{inrShort(c.packagingFeeInr)}<Approx paise={c.packagingFeeInr} /></> },
    { key: 'handling', amount: t('site.plans.fees.handling.amount', { pct: shippingHandlingPctText(c), min: inrShort(c.shippingHandlingFeeMinInr) }) },
    { key: 'shopper', amount: t('site.plans.fees.shopper.amount', { pct: c.personalShoppingFeePct, min: inrShort(c.minimumServiceFeeInr) }) },
    { key: 'concierge', amount: t('site.plans.fees.concierge.amount', { price: inrShort(c.conciergeFeeFromInr) }) },
    { key: 'repack', amount: t('site.plans.fees.repack.amount', { price: inrShort(c.repackFeeInr) }) },
    { key: 'fragile', amount: t('site.plans.fees.fragile.amount', { price: inrShort(c.fragileProtectionPerItemInr) }) },
    { key: 'gift', amount: t('site.plans.fees.gift.amount', { price: inrShort(c.giftPackagingFromInr) }) },
    c.storagePolicyConfirmed
      ? { key: 'storage', amount: t('site.plans.fees.storage.amount', { days: c.freeStorageDays, fee: inrShort(c.storageFeePerDayInr) }) }
      : { key: 'storagePending', amount: t('site.plans.fees.storagePending.amount') },
    // GST wording from the tax adviser (Dec 2026): each line's place of supply decides CGST + SGST, IGST or export.
    ...(c.feeGstPct > 0 && gstScope !== 'none' ? [{ key: 'gst', amount: t('site.plans.fees.gst.amount', { pct: c.feeGstPct }) }] : []),
    { key: 'carrier', amount: t('site.plans.fees.carrier.amount') },
    { key: 'duties', amount: t('site.plans.fees.duties.amount') },
  ];
  const stored = c.freeStorageDays + 10;
  return (
    <div>
      <ScrollableTable label={t('site.plans.feesTitle')} className="rounded-3xl border border-line bg-white">
        <table className="w-full min-w-[40rem] text-left text-sm" data-testid="fee-table">
          <caption className="sr-only">{t('site.plans.feesTitle')}</caption>
          <thead className="bg-mist-100 text-xs uppercase tracking-wider text-muted">
            <tr>
              <th scope="col" className="px-5 py-3">{t('site.plans.feesHead.fee')}</th>
              <th scope="col" className="px-5 py-3">{t('site.plans.feesHead.amount')}</th>
              <th scope="col" className="px-5 py-3">{t('site.plans.feesHead.when')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className="px-5 py-4 align-top font-semibold text-charcoal-900">{t(`site.plans.fees.${r.key}.name`)}</th>
                <td className="px-5 py-4 align-top text-charcoal-900">{r.amount}</td>
                <td className="px-5 py-4 align-top text-muted">{t(`site.plans.fees.${r.key}.when`, r.vars)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollableTable>
      {c.storagePolicyConfirmed && (
        <div className="mt-5 rounded-2xl border-l-4 border-accent-500 bg-mist-50 p-4 text-sm text-charcoal-800" role="note" data-testid="storage-example">
          <p className="font-semibold">{t('site.plans.storageExampleTitle')}</p>
          <p className="mt-1">{t('site.plans.storageExample', { stored, extra: 10, fee: inrShort(c.storageFeePerDayInr), total: inrShort(c.storageFeePerDayInr * 10) })}</p>
        </div>
      )}
    </div>
  );
}

function SpeedComparison() {
  return (
    <div>
      <div className="grid gap-6 md:grid-cols-2">
        {(['ECONOMY', 'EXPRESS'] as const).map((type) => (
          <article key={type} className="rounded-3xl border border-line bg-white p-6 sm:p-8">
            <h3 className="font-display text-2xl font-semibold text-navy-900">{t(`site.plans.${type.toLowerCase()}.name`)}</h3>
            <div className="mt-4">
              <Bullets items={messages<string[]>(`site.plans.${type.toLowerCase()}.points`)} />
            </div>
            <p className="mt-5 text-sm font-semibold text-navy-800">{t('site.plans.planningWindow', { range: transitLabel(type) })}</p>
          </article>
        ))}
      </div>
      <p className="mt-5 rounded-2xl border-l-4 border-accent-500 bg-mist-50 p-4 text-sm text-charcoal-800" role="note">{t('site.plans.planningNote')}</p>
    </div>
  );
}

/** Shipping charge for a carrier amount: carrier + our handling, whole rupees (the carrier rate is never shown on its own). */
const shippingChargeOf = (carrierInr: number, h: { pct: number; minInr: number }) => wholeRupees(carrierInr) + wholeRupees(shippingHandlingFee(wholeRupees(carrierInr), h));

/**
 * The all-in price customers compare: carrier + our handling + that carrier's forwarding & consolidation fee, in whole
 * rupees. GST (exports go without it) and import duties are extra and said so beside every all-in figure.
 */
const allInOf = (shippingChargeInr: number, c: PublicConfig, carrierCode?: string) => shippingChargeInr + wholeRupees(forwardingFeeFor(c, carrierCode));

type RateCtx = Parameters<typeof estimateShipment>[1];

/** The lowest all-in price for a parcel of this weight to a destination, across the services on offer. */
function cheapestAllIn(country: string, kg: number, c: PublicConfig, ctx: RateCtx): number | undefined {
  const priced = estimateShipment({ destinationCountry: country, actualWeightKg: kg, contents: 'GENERAL', service: 'COMPARE' }, ctx)
    .services.filter((s) => s.estimateType !== 'quote_required' && s.estimateType !== 'estimated_range' && s.totalBeforeTaxesInr !== undefined)
    .map((s) => allInOf(s.totalBeforeTaxesInr!, c, s.carrierCode));
  return priced.length ? Math.min(...priced) : undefined;
}

/** One all-in "from" price per featured destination for a 1 kg parcel, shown at the top of the page. */
function AllInExamples({ c }: { c: PublicConfig }) {
  const kg = 1;
  const ctx = { stage: env.stage, handlingFee: { pct: c.shippingHandlingFeePct, minInr: c.shippingHandlingFeeMinInr }, carriers: c.carriers };
  const items = FEATURED_DESTINATIONS.map((code) => ({ code, amount: cheapestAllIn(code, kg, c, ctx) })).filter((i): i is { code: string; amount: number } => i.amount !== undefined);
  if (!items.length) return null;
  return (
    <div className="mt-8 max-w-4xl rounded-3xl border border-line bg-white p-5 sm:p-6" data-testid="all-in-examples">
      <p className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.plans.allInTitle', { kg })}</p>
      <ul className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((i) => (
          <li key={i.code} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-charcoal-900">{getCountry(i.code)?.name}</span>
            <span className="text-right">
              <span className="font-semibold text-navy-900">{t('site.plans.allInFrom', { amount: inrShort(i.amount) })}</span>
              <span className="block text-xs text-muted"><Approx paise={i.amount} /></span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-muted">{t('site.plans.allInNote', { fee: inrShort(c.packagingFeeInr) })}</p>
    </div>
  );
}

function RateCell({ s, c, country, kg, from, ctx }: { s: ServiceEstimate; c: PublicConfig; country: string; kg: number; from?: { carrierAmountInr: number; weightKg: number; carrierCode?: string }; ctx: RateCtx }) {
  if (s.estimateType === 'quote_required' || s.carrierAmountInr === undefined) {
    // The quote form opens with this destination, weight and service already filled in, never at the start of the calculator.
    const href = `/shipping-calculator/?country=${country}&weight=${kg}&service=${s.serviceType}#quote`;
    return (
      <span className="flex flex-col gap-1">
        <Link href={href} className="text-sm font-semibold text-navy-800 underline underline-offset-2" title={t('site.plans.rateUnavailable')}>
          {t('site.plans.rateRequest')}
        </Link>
        {from && <span className="text-xs text-muted" data-testid="from-price">{t('site.plans.rateFrom', { amount: inrShort(allInOf(shippingChargeOf(from.carrierAmountInr, carrierHandlingRule(ctx, from.carrierCode)), c, from.carrierCode)), kg: from.weightKg })}</span>}
      </span>
    );
  }
  // All-in: the shipping charge plus the forwarding & consolidation fee, so the table matches what a customer pays.
  const low = allInOf(s.totalBeforeTaxesInr!, c, s.carrierCode);
  const high = s.estimateType === 'estimated_range' && s.totalBeforeTaxesMaxInr !== undefined ? allInOf(s.totalBeforeTaxesMaxInr, c, s.carrierCode) : undefined;
  return (
    <span className="flex flex-col gap-1">
      <span className="font-semibold text-charcoal-900">
        {high !== undefined ? `${inrShort(low)}–${inrShort(high)}` : inrShort(low)}
      </span>
      <span className="text-xs text-muted"><Approx paise={low} maxPaise={high} /></span>
      <span className="text-[11px] leading-tight text-accent-700">
        {t(`site.calc.badge.${s.estimateType}`)}
      </span>
    </span>
  );
}

function RateTable({ c }: { c: PublicConfig }) {
  const [kg, setKg] = useState<number>(WEIGHT_PRESETS_KG[0]);
  const ctx = { stage: env.stage, handlingFee: { pct: c.shippingHandlingFeePct, minInr: c.shippingHandlingFeeMinInr }, carriers: c.carriers };
  const rows = FEATURED_DESTINATIONS.map((code) => ({
    code,
    services: estimateShipment({ destinationCountry: code, actualWeightKg: kg, contents: 'GENERAL', service: 'COMPARE' }, ctx).services,
    // "from ₹…": the lowest priced weight band for the destination, when at least one band has data.
    from: { ECONOMY: fromPrice('ECONOMY', code, ctx) } as Record<string, ReturnType<typeof fromPrice>>,
  }));
  const columns = rows[0]?.services.map((s) => s.serviceType) ?? [];
  const sources = new Map<string, { date: string; fuelIncluded: boolean }>();
  // Customer-facing label only (carrier and service), never the internal source title of the rate card.
  rows.forEach((r) => r.services.forEach((s) => s.rateSource && s.lastUpdated && s.carrierName && sources.set(estimateLabel(s, ' '), { date: s.lastUpdated, fuelIncluded: !!s.fuelIncluded })));
  return (
    <div>
      <fieldset>
        <legend className="mb-3 text-sm font-semibold text-charcoal-900">{t('site.plans.rateWeight')}</legend>
        <div className="flex flex-wrap gap-2">
          {WEIGHT_PRESETS_KG.map((w) => (
            <label key={w} className={cx('cursor-pointer rounded-full border px-5 py-2 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-accent-600', kg === w ? 'border-navy-800 bg-navy-800 text-mist-50' : 'border-line bg-white text-charcoal-900')}>
              <input type="radio" name="rate-weight" value={w} checked={kg === w} onChange={() => setKg(w)} className="sr-only" />
              {w} kg
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-6">
       <ScrollableTable label={`${t('site.plans.rateTitle')} — ${kg} kg`} className="rounded-3xl border border-line bg-white">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <caption className="sr-only">{t('site.plans.rateTitle')} — {kg} kg</caption>
          <thead className="bg-mist-100 text-xs uppercase tracking-wider text-muted">
            <tr>
              <th scope="col" className="px-5 py-3">{t('site.plans.rateDestination')}</th>
              {/* One column per service on offer (a service no switched-on provider offers is left out). */}
              {columns.map((type) => <th key={type} scope="col" className="px-5 py-3">{t(type === 'EXPRESS' ? 'site.plans.rateExpress' : 'site.plans.rateEconomy')}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.code}>
                <th scope="row" className="px-5 py-4 font-semibold text-charcoal-900">{getCountry(r.code)?.name}</th>
                {r.services.map((s) => (
                  <td key={s.serviceType} className="px-5 py-4 align-top"><RateCell s={s} c={c} country={r.code} kg={kg} from={r.from[s.serviceType]} ctx={ctx} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
       </ScrollableTable>
      </div>
      <div className="mt-4 space-y-2 text-xs text-muted">
        {[...sources].map(([title, d]) => <p key={title}>{t(d.fuelIncluded ? 'site.plans.rateSourceFuelIncluded' : 'site.plans.rateSource', { source: title, date: date(d.date) })}</p>)}
        <p>{t('site.plans.rateHandling', { pct: shippingHandlingPctText(c), min: inrShort(c.shippingHandlingFeeMinInr), fee: inrShort(c.packagingFeeInr) })}</p>
        <CurrencyNote />
        <p className="font-medium text-charcoal-800">{t('site.plans.rateNote')}</p>
      </div>
      <LinkButton href="/shipping-calculator/" className="mt-6 px-7 py-3">{t('site.plans.rateCta')}</LinkButton>
    </div>
  );
}

function PolicyLinks() {
  const links = {
    shipping: ['/legal/shipping-policy/', t('legal.links.shipping-policy')],
    refunds: ['/legal/refund-policy/', t('legal.links.refund-policy')],
    restricted: ['/legal/restricted-products/', t('legal.links.restricted-products')],
    customs: ['/legal/customs-duties/', t('legal.links.customs-duties')],
  } as const;
  const parts = messages<string>('site.plans.policyLinks').split(/\{\{(\w+)\}\}/);
  return (
    <p className="mt-6 text-sm text-muted">
      {parts.map((part, i) => {
        const link = i % 2 ? links[part as keyof typeof links] : undefined;
        return link ? <Link key={part} href={link[0]} className="font-semibold text-navy-800 underline underline-offset-2">{link[1]}</Link> : part;
      })}
    </p>
  );
}

export function PlansPricing() {
  const { config: c } = usePublicConfig();
  return (
    <>
      <section className="bg-mist-100">
        <div className="mx-auto max-w-7xl px-4 pb-14 pt-14 sm:px-6 lg:pb-20 lg:pt-20">
          <h1 className="max-w-3xl font-display text-4xl font-semibold leading-tight text-navy-900 sm:text-5xl">{t('site.plans.title')}</h1>
          <p className="mt-5 max-w-2xl text-lg text-muted">{t('site.plans.intro')}</p>
          <AllInExamples c={c} />
          <LinkButton href="/shipping-calculator/" className="mt-8 px-7 py-3.5 text-base">{t('site.plans.cta')}</LinkButton>
          <CurrencyControl />
        </div>
      </section>

      <SiteSection id="included" title={t('site.plans.includedTitle')} intro={t('site.plans.includedIntro', { fee: inrShort(c.packagingFeeInr) })} tone="tint">
        <Included c={c} />
      </SiteSection>

      <SiteSection id="plans" title={t('site.plans.plansTitle')}>
        <Plans c={c} />
      </SiteSection>


      <SiteSection id="optional" title={t('site.plans.optionalTitle')} intro={t('site.plans.optionalIntro')} tone="tint">
        <OptionalServices c={c} />
      </SiteSection>

      <SiteSection id="economy-express" title={t('site.plans.speedTitle')}>
        <SpeedComparison />
      </SiteSection>

      <SiteSection id="rates" title={t('site.plans.rateTitle')} intro={t('site.plans.rateIntro')} tone="tint">
        <RateTable c={c} />
      </SiteSection>

      <SiteSection id="fees" title={t('site.plans.feesTitle')} intro={t('site.plans.feesIntro')}>
        <FeeTable c={c} />
      </SiteSection>

      <SiteSection id="policy" title={t('site.plans.policyTitle')} tone="tint">
        <div className="max-w-3xl">
          <Bullets items={messages<string[]>('site.plans.policy')} />
          <PolicyLinks />
        </div>
      </SiteSection>
    </>
  );
}
