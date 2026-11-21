'use client';

import { Section } from '@/components/marketing/Sections';
import { HamperRequestForm } from '@/components/marketing/HamperRequestForm';
import { ProductGrid, type PublicProduct } from '@/components/marketing/ProductGrid';
import { useHampers } from '@/components/marketing/HampersAvailability';
import { t } from '@/i18n';

/** Shown instead of the hamper cards while there are none: friendly, and it points at the form below. */
function ComingSoon() {
  return (
    <div className="rounded-3xl border border-dashed border-accent-500 bg-white p-8 text-center" data-testid="hampers-coming-soon">
      <p className="font-display text-xl text-charcoal-900">{t('gifts.comingSoon')}</p>
    </div>
  );
}

/**
 * "Our hampers" (cards with "Choose this hamper", or a friendly "coming soon" while there are none) followed by the
 * request form, which is always there: choosing a card fills its "Selected hamper" field.
 */
export function HampersSection({ catalog }: { catalog: PublicProduct[] }) {
  const { setCount, setHampers, selected, choose } = useHampers();
  return (
    <>
      <Section title={t('gifts.hampersTitle')} id="hampers">
        <ProductGrid kind="HAMPER" catalog={catalog} empty={<ComingSoon />} onCount={setCount} onItems={setHampers} onChoose={choose} chosen={selected} />
      </Section>
      <Section title={t('gifts.requestTitle')} id="request" tone="tint">
        <HamperRequestForm />
      </Section>
    </>
  );
}
