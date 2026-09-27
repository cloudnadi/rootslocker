import { notFound } from 'next/navigation';
import { LegalContent } from '@/components/marketing/LegalContent';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { LEGAL_SLUGS } from '@/lib/legal';
import { pageMetadata } from '@/lib/seo';

export const dynamicParams = false;
export function generateStaticParams() {
  return LEGAL_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const title = t(`legal.links.${slug}`);
  return pageMetadata({ title, description: title, path: `/legal/${slug}/` });
}

/** Legal pages are admin-editable (Content) and fetched at view time; no legal claims are hard-coded. */
export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!(LEGAL_SLUGS as readonly string[]).includes(slug)) notFound();
  return (
    <SimplePage title={t(`legal.links.${slug}`)}>
      <LegalContent slug={slug} />
    </SimplePage>
  );
}
