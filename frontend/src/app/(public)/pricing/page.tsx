import Link from 'next/link';
import { PricingTable } from '@/components/marketing/PricingTable';
import { CheckList, CtaBand, SimplePage } from '@/components/marketing/Sections';
import { messages, t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('pricing.title'), description: t('pricing.intro'), path: '/pricing/' });

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="mb-4 font-serif text-2xl font-semibold text-charcoal-950">{title}</h2>
      {children}
    </section>
  );
}

function PolicyLinks() {
  const links = {
    terms: ['/legal/terms/', t('legal.links.terms')],
    shipping: ['/legal/shipping-policy/', t('legal.links.shipping-policy')],
    refunds: ['/legal/refund-policy/', t('legal.links.refund-policy')],
  } as const;
  // Split the sentence on its {{placeholders}} so each becomes a link.
  const parts = messages<string>('pricing.policies').split(/\{\{(\w+)\}\}/);
  return (
    <p className="mt-12 text-sm text-charcoal-600">
      {parts.map((part, i) => {
        const link = i % 2 ? links[part as keyof typeof links] : undefined;
        return link ? <Link key={part} href={link[0]} className="font-semibold text-gold-700 underline">{link[1]}</Link> : part;
      })}
    </p>
  );
}

export default function PricingPage() {
  return (
    <>
      <SimplePage title={t('pricing.title')} intro={t('pricing.intro')}>
        <h2 className="mb-4 font-serif text-2xl font-semibold text-charcoal-950">{t('pricing.feesTitle')}</h2>
        <PricingTable />
        <Block title={t('pricing.included.title')}>
          <CheckList items={messages<string[]>('pricing.included.items')} />
        </Block>
        <Block title={t('pricing.shippingCalc.title')}>
          <div className="space-y-4 text-charcoal-800">
            <p>{t('pricing.shippingCalc.body')}</p>
            <p className="rounded-2xl border border-gold-500/30 bg-ivory-100 p-5">{t('pricing.shippingCalc.example')}</p>
            <p>{t('pricing.shippingCalc.estimate')}</p>
          </div>
        </Block>
        <Block title={t('pricing.save.title')}>
          <CheckList items={messages<string[]>('pricing.save.items')} />
        </Block>
        <Block title={t('pricing.paying.title')}>
          <CheckList items={messages<string[]>('pricing.paying.items')} />
        </Block>
        <Block title={t('pricing.notIncluded.title')}>
          <ul className="list-disc space-y-2 pl-6 text-charcoal-800">
            {messages<string[]>('pricing.notIncluded.items').map((i) => <li key={i}>{i}</li>)}
          </ul>
        </Block>
        <PolicyLinks />
      </SimplePage>
      <CtaBand />
    </>
  );
}
