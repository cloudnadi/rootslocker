import { ContactForm } from '@/components/marketing/ContactForm';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('contact.title'), description: t('contact.intro'), path: '/contact/' });

export default function ContactPage() {
  return (
    <SimplePage title={t('contact.title')} intro={t('contact.intro')}>
      <ContactForm />
    </SimplePage>
  );
}
