import { LockerCta } from './LockerCta';
import Link from 'next/link';
import { messages, t } from '@/i18n';
import { Eyebrow, SiteSection } from './Landing';
import { StorageText } from './StorageText';

/** A sample address with dummy data: the real one appears in the customer's account after sign-up. */
function SampleAddressCard() {
  const rows: [string, string][] = [
    [t('site.locker.labelName'), t('site.locker.sampleName')],
    [t('site.locker.labelLine1'), t('site.locker.sampleLine1')],
    [t('site.locker.labelLine2'), t('site.locker.sampleLine2')],
    [t('site.locker.labelCity'), t('site.locker.sampleCity')],
    [t('site.locker.labelPhone'), t('site.locker.samplePhone').replace(/^Phone: /, '')],
  ];
  return (
    <figure className="rounded-3xl border border-dashed border-accent-500 bg-white p-6 shadow-card sm:p-8" data-testid="sample-address">
      <figcaption className="flex items-center justify-between gap-3">
        <span className="font-display text-xl font-semibold text-navy-900">{t('site.locker.sampleTitle')}</span>
        <span className="rounded-full bg-accent-100 px-3 py-1 text-xs font-bold uppercase tracking-widest text-accent-800">{t('site.locker.sampleBadge')}</span>
      </figcaption>
      <p className="mt-2 text-sm text-muted">{t('site.locker.sampleIntro')}</p>
      <dl className="mt-5 divide-y divide-line text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr]">
            <dt className="font-semibold text-charcoal-900">{k}</dt>
            <dd className="font-mono text-charcoal-800">{v}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

export function LockerContent() {
  return (
    <>
      <section className="bg-mist-100">
        <div className="mx-auto grid max-w-7xl items-start gap-10 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pb-24 lg:pt-20">
          <div>
            <Eyebrow>{t('nav.myLocker')}</Eyebrow>
            <h1 className="mt-5 font-display text-4xl font-semibold leading-[1.1] text-navy-900 sm:text-5xl">{t('lockerPage.title')}</h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">{t('lockerPage.intro')}</p>
            <ul className="mt-6 space-y-3">
              {messages<string[]>('lockerPage.points').map((i) => (
                <li key={i} className="flex gap-3 text-charcoal-800">
                  <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-navy-800 text-[10px] text-accent-400" aria-hidden="true">✓</span>
                  <StorageText template={i} />
                </li>
              ))}
            </ul>
            <div className="mt-8">
              <LockerCta variant="accent" className="px-7 py-3.5 text-base" label={t('lockerPage.cta')} signedInLabel={t('lockerPage.ctaSignedIn')} />
            </div>
          </div>
          <SampleAddressCard />
        </div>
      </section>

      <SiteSection id="fill-in" title={t('site.locker.fillTitle')} intro={t('site.locker.fillIntro')} tone="tint">
        <ol className="grid max-w-3xl gap-4">
          {messages<string[]>('site.locker.fillSteps').map((s, i) => (
            <li key={s} className="flex gap-4 rounded-2xl border border-line bg-mist-50 p-5">
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-navy-800 text-sm font-bold text-mist-50">{i + 1}</span>
              <span className="text-charcoal-900"><span className="sr-only">Step {i + 1}: </span>{s}</span>
            </li>
          ))}
        </ol>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {(['amazon', 'flipkart'] as const).map((k) => (
            <article key={k} className="rounded-3xl border border-line bg-white p-6">
              <h3 className="font-display text-xl font-semibold text-navy-900">{t(`site.locker.${k}`)}</h3>
              <p className="mt-2 text-sm text-charcoal-800">{t(`site.locker.${k}Tip`)}</p>
            </article>
          ))}
        </div>
      </SiteSection>

      <SiteSection id="storage" title={t('lockerPage.storageTitle')}>
        <p className="max-w-3xl text-charcoal-800"><StorageText template={t('lockerPage.storageText')} /></p>
      </SiteSection>

      <SiteSection id="consolidation" title={t('site.locker.oneFeeTitle')} tone="tint">
        <div className="max-w-3xl space-y-3 text-charcoal-800">
          <p>{t('site.locker.oneFeeText')}</p>
          <p className="text-sm text-muted">{t('site.locker.oneFeeNote')}</p>
          <p><Link href="/shipping-calculator/" className="font-semibold text-navy-800 underline underline-offset-2">{t('lockerPage.consolidationLink')}</Link></p>
        </div>
      </SiteSection>
    </>
  );
}
