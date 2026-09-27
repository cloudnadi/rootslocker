import { CtaBand, HowItWorksSteps, Section } from '@/components/marketing/Sections';
import { messages, t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('howItWorks.title'), description: t('howItWorks.intro'), path: '/how-it-works/' });

export default function HowItWorksPage() {
  const models = messages<{ title: string; text: string }[]>('howItWorks.models');
  return (
    <>
      <Section title={t('howItWorks.title')} intro={t('howItWorks.intro')} tone="cream">
        <HowItWorksSteps />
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
