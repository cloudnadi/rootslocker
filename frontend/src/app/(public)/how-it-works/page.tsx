import Link from 'next/link';
import { CtaBand, Section } from '@/components/marketing/Sections';
import { HowItWorksSection } from '@/components/site/Landing';
import { ConfigText } from '@/components/site/ConfigText';
import { messages, t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('howItWorks.title'), description: t('site.home.howIntro'), path: '/how-it-works/' });

export default function HowItWorksPage() {
  const models = messages<{ title: string; text: string }[]>('howItWorks.models');
  const walkthrough = messages<{ title: string; text: string; link?: { label: string; href: string } }[]>('howItWorks.walkthrough');
  return (
    <>
      {/* The same four steps as the home page, so customers see one version of how the service works. */}
      <HowItWorksSection asPage />
      <Section title={t('howItWorks.walkthroughTitle')} intro={t('howItWorks.walkthroughIntro')}>
        <ol className="space-y-4" data-testid="first-shipment-walkthrough">
          {walkthrough.map((w, i) => (
            <li key={w.title} className="flex gap-4 rounded-3xl border border-charcoal-900/10 bg-white p-6">
              <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-navy-800 font-semibold text-mist-50">{i + 1}</span>
              <div>
                <h3 className="text-lg font-bold">{w.title}</h3>
                <p className="mt-2 text-charcoal-600"><ConfigText template={w.text} /></p>
                {w.link && <Link href={w.link.href} className="mt-2 inline-block font-semibold text-navy-800 underline underline-offset-2">{w.link.label}</Link>}
              </div>
            </li>
          ))}
        </ol>
      </Section>
      <Section title={t('howItWorks.modelsTitle')}>
        <ul className="grid gap-5 md:grid-cols-2">
          {models.map((m) => (
            <li key={m.title} className="rounded-3xl border border-charcoal-900/10 bg-white p-6">
              <h3 className="text-lg font-bold">{m.title}</h3>
              <p className="mt-2 text-charcoal-600">{m.text}</p>
            </li>
          ))}
        </ul>
      </Section>
      <CtaBand />
    </>
  );
}
