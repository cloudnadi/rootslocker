'use client';

import type { ContentPage } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, useAdminApi } from '@/components/admin/common';
import { Badge, DataTable, ErrorState, Loading, PageHeader, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function AdminContent() {
  const { data, error, loading, reload } = useAdminApi<{ items: ContentPage[]; managedSlugs: string[]; defaultSlugs: string[] }>('/admin/content');
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const bySlug = new Map(data.items.map((c) => [c.id, c]));
  const defaults = new Set(data.defaultSlugs);
  return (
    <RequirePermission permission="content:write">
      <PageHeader title={t('admin.nav.content')} intro="Edit legal pages, FAQ and banners without code changes. Content is rendered as safe, restricted markdown." />
      <DataTable head={['Page', 'Kind', 'Published', 'Updated']}>
        {data.managedSlugs.map((slug) => {
          const c = bySlug.get(slug);
          return (
            <tr key={slug}>
              <Td><AdminLink href={`/admin/content/edit/?slug=${slug}`}>{c?.title ?? slug}</AdminLink></Td>
              <Td>{c?.kind ?? '—'}</Td>
              <Td>{c ? <Badge tone={c.published ? 'green' : 'accent'}>{c.published ? 'Published' : 'Draft'}</Badge> : defaults.has(slug) ? <Badge tone="accent">Built-in draft</Badge> : <Badge>Not created</Badge>}</Td>
              <Td>{date(c?.updatedAt)}</Td>
            </tr>
          );
        })}
      </DataTable>
    </RequirePermission>
  );
}
