import { Suspense } from 'react';
import { ContactForm } from '@/components/marketing/ContactForm';
import { ContactPanel } from '@/components/marketing/ContactPanel';
import { SimplePage } from '@/components/marketing/Sections';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('contact.title'), description: t('contact.intro'), path: '/contact/' });

export default function ContactPage() {
  return (
    <SimplePage title={t('contact.title')} intro={t('contact.intro')}>
      <div className="grid gap-8 lg:grid-cols-[1.6fr_1fr] lg:items-start">
        <Suspense fallback={<Loading />}>
          <ContactForm />
        </Suspense>
        <ContactPanel />
      </div>
    </SimplePage>
  );
}
