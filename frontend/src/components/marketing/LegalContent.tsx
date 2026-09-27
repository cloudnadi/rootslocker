'use client';

import { Alert, Loading } from '@/components/ui';
import { Markdown } from '@/components/ui/Markdown';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date } from '@/lib/format';

export function LegalContent({ slug }: { slug: string }) {
  const { data, error, loading } = useApi<{ title: string; body: string; updatedAt: string }>(`/public/content/${slug}`, 'public');
  if (loading) return <Loading />;
  if (error || !data) return <Alert>{t('legal.unavailable')}</Alert>;
  return (
    <article>
      <p className="mb-6 text-sm text-charcoal-600">{t('legal.lastUpdated', { date: date(data.updatedAt) })}</p>
      <Markdown source={data.body} />
    </article>
  );
}
