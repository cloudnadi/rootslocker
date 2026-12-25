'use client';

import Link from 'next/link';
import { calculateQuotation, SUPPORT_CONTACT } from '@rootslocker/shared';
import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';
import { inrShort } from '@/lib/format';
import { usePublicConfig } from '@/lib/public-config';
import { Approx, CurrencyControl } from './Approx';
import { ConfigText } from './ConfigText';
import { Eyebrow, SiteSection } from './Landing';

const EXAMPLE_PRODUCTS_INR = 500000; // ₹5,000 in paise

/** Typical turnaround in business days, once confirmed by the business [CONFIRM]. Until then the page says timing is on the quotation. */
const TURNAROUND_DAYS: { min: number; max: number } | null = null;

export function PersonalShopperContent() {
  const { config: c } = usePublicConfig();
  const example = calculateQuotation({ productValueInr: EXAMPLE_PRODUCTS_INR, applyServiceFee: true }, { config: c });
  const fee = example.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
  const faq = messages<{ q: string; a: string }[]>('site.shopper.faq');
  return (
    <>
      <section className="bg-mist-100">
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-6 lg:pb-24 lg:pt-20">
          <Eyebrow>{t('site.shopper.eyebrow')}</Eyebrow>
          <h1 className="mt-5 max-w-3xl font-display text-4xl font-semibold leading-[1.1] text-navy-900 sm:text-5xl">{t('site.shopper.title')}</h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted">{t('site.shopper.intro')}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <LinkButton href="/personal-shopper/request/" variant="accent" className="px-7 py-3.5 text-base">{t('site.shopper.cta')}</LinkButton>
            <Link href="/plans-pricing/" className="px-2 py-3 font-semibold text-navy-800 underline decoration-accent-500 underline-offset-4">{t('site.shopper.ctaSecondary')}</Link>
          </div>
          <p className="mt-3 text-sm text-muted">{t('site.shopper.ctaNoAccount')}</p>
        </div>
      </section>

      <SiteSection id="how" title={t('personalShopperPage.title')} tone="tint">
        <ol className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {messages<string[]>('personalShopperPage.steps').map((s, i) => (
            <li key={s} className="rounded-3xl border border-line bg-white p-6">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-navy-800 font-display text-lg font-semibold text-mist-50" aria-hidden="true">{i + 1}</span>
              <p className="mt-4 text-sm leading-relaxed text-charcoal-900"><span className="sr-only">Step {i + 1}: </span>{s}</p>
            </li>
          ))}
        </ol>
      </SiteSection>

      <SiteSection id="fee" title={t('site.shopper.feeTitle')}>
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-3xl border border-navy-800 bg-white p-6 shadow-card sm:p-8">
            <p className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.shopper.feeLabel')}</p>
            <p className="mt-3 font-display text-4xl font-semibold text-navy-900">{c.personalShoppingFeePct}%</p>
            <p className="mt-3 text-charcoal-800" data-testid="shopper-fee">
              {t('site.shopper.feeText', { pct: c.personalShoppingFeePct, min: inrShort(c.minimumServiceFeeInr) })}
              <Approx paise={c.minimumServiceFeeInr} />
            </p>
            <CurrencyControl />
          </div>
          <figure className="rounded-3xl border border-dashed border-accent-500 bg-mist-50 p-6 sm:p-8">
            <figcaption className="text-xs font-bold uppercase tracking-widest text-accent-700">{t('site.shopper.quoteTitle')}</figcaption>
            <p className="mt-2 text-sm text-muted">{t('site.shopper.quoteIntro')}</p>
            <dl className="mt-4 space-y-2 text-sm" data-testid="shopper-quote">
              <div className="flex justify-between gap-4"><dt>{t('site.shopper.quoteProduct')}</dt><dd className="font-semibold">{inrShort(EXAMPLE_PRODUCTS_INR)}<Approx paise={EXAMPLE_PRODUCTS_INR} /></dd></div>
              <div className="flex justify-between gap-4"><dt>{t('site.shopper.quoteFee', { pct: c.personalShoppingFeePct })}</dt><dd className="font-semibold">{inrShort(fee)}<Approx paise={fee} /></dd></div>
              <div className="flex justify-between gap-4 border-t border-line pt-2"><dt>{t('site.shopper.quoteTotal')}</dt><dd className="font-bold text-navy-900">{inrShort(example.totalInr)}<Approx paise={example.totalInr} /></dd></div>
            </dl>
            <p className="mt-4 text-xs text-muted">{t('site.shopper.quoteNote')}</p>
          </figure>
        </div>
      </SiteSection>

      <SiteSection id="send" title={t('site.shopper.sendTitle')} tone="tint">
        <ul className="grid max-w-3xl gap-3">
          {messages<string[]>('site.shopper.sendItems').map((i) => (
            <li key={i} className="flex gap-3 text-charcoal-800">
              <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-navy-800 text-[10px] text-accent-400" aria-hidden="true">✓</span>
              {i}
            </li>
          ))}
        </ul>
      </SiteSection>

      <SiteSection id="turnaround" title={t('site.shopper.turnaroundTitle')}>
        <p className="max-w-3xl text-charcoal-800" data-testid="shopper-turnaround">
          {TURNAROUND_DAYS ? `${TURNAROUND_DAYS.min}–${TURNAROUND_DAYS.max} business days.` : t('site.shopper.turnaroundPending', { reply: SUPPORT_CONTACT.replyTime })}
        </p>
      </SiteSection>

      <SiteSection id="stores" title={t('site.shopper.storesTitle')} intro={t('site.shopper.storesIntro')} tone="tint">
        <ul className="flex flex-wrap gap-2">
          {messages<string[]>('site.shopper.stores').map((s) => (
            <li key={s} className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold text-charcoal-900">{s}</li>
          ))}
        </ul>
        <p className="mt-5 max-w-3xl text-sm text-muted">{t('site.shopper.storesNote')}</p>
      </SiteSection>

      <SiteSection id="faq" title={t('site.shopper.faqTitle')}>
        <div className="max-w-3xl space-y-3">
          {faq.map((i) => (
            <details key={i.q} className="group rounded-2xl border border-line bg-white p-5 open:shadow-card">
              <summary className="cursor-pointer list-none font-semibold text-charcoal-900 marker:hidden [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between gap-4">
                  {i.q}
                  <span className="text-xl text-accent-700 transition group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
                </span>
              </summary>
              <p className="mt-3 leading-relaxed text-muted"><ConfigText template={i.a} /></p>
            </details>
          ))}
        </div>
        <p className="mt-6"><Link href="/faq/" className="font-semibold text-navy-800 underline underline-offset-2">{t('site.shopper.faqMore')}</Link></p>
      </SiteSection>

      <section className="bg-navy-800">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-14 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="max-w-2xl font-display text-3xl font-semibold text-mist-50 sm:text-4xl">{t('site.shopper.finalTitle')}</h2>
          <LinkButton href="/personal-shopper/request/" variant="accent" className="px-7 py-3.5 text-base">{t('site.shopper.cta')}</LinkButton>
        </div>
      </section>
    </>
  );
}
