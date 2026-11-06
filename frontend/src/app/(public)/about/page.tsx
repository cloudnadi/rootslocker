import { AboutContent } from '@/components/site/AboutContent';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.about.metaTitle'), description: t('site.about.intro'), path: '/about/' });

export default function AboutPage() {
  return <AboutContent />;
}
