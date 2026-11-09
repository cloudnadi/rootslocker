'use client';

import { useState } from 'react';
import { Section } from '@/components/marketing/Sections';
import { CustomHamperForm } from '@/components/marketing/CustomHamperForm';
import { ProductGrid, type PublicProduct } from '@/components/marketing/ProductGrid';
import { useHampers } from '@/components/marketing/HampersAvailability';
import { t } from '@/i18n';

/**
 * "Our hampers" while there are ready-made hampers; once the live catalogue is known to be empty,
 * the same block becomes "Request a custom hamper".
 */
export function HampersSection({ catalog }: { catalog: PublicProduct[] }) {
  const [empty, setEmpty] = useState(false);
  const { setCount } = useHampers();
  return (
    <Section title={empty ? t('gifts.custom.title') : t('gifts.hampersTitle')} id="hampers">
      <ProductGrid kind="HAMPER" catalog={catalog} empty={<CustomHamperForm />} onEmpty={setEmpty} onCount={setCount} />
    </Section>
  );
}
