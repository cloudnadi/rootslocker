'use client';

import type { ContentPage } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, Input, Loading, PageHeader, Select, Textarea } from '@/components/ui';
import { Markdown } from '@/components/ui/Markdown';
import { t } from '@/i18n';

function ContentEditor() {
  const slug = useSearchParams().get('slug') ?? '';
  const { data, loading, reload } = useAdminApi<(ContentPage & { isDefault?: boolean }) | null>(slug ? `/admin/content/${slug}` : null);
  const [body, setBody] = useState<string>();
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (loading) return <Loading />;
  const current = body ?? data?.body ?? '';
  const defaultKind = slug === 'faq' ? 'FAQ' : slug.endsWith('banner') ? 'BANNER' : 'LEGAL';
  return (
    <>
      <PageHeader title={data?.title ?? slug} intro={`/${slug}`} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {data?.isDefault && (
        <div className="mb-4">
          <Alert tone="warning">
            The website is showing RootsLocker&apos;s built-in draft of this page. Have it reviewed by a lawyer; saving here replaces the draft with your version.
          </Alert>
        </div>
      )}
      <p className="mb-4 text-sm text-charcoal-600">
        Placeholders such as {'{{freeStorageDays}}'}, {'{{handlingFee}}'}, {'{{supportEmail}}'} or {'{{grievanceOfficerName}}'} are filled from Configuration when the page is shown, so fees stay in sync.
      </p>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              await adminApi(`/admin/content/${slug}`, { method: 'PUT', body: { kind: f.get('kind'), title: f.get('title'), body: current, published: f.get('published') === 'on', locale: 'en' } });
              setMsg({ tone: 'success', text: 'Saved and audited.' });
              void reload();
            } catch (err) {
              setMsg({ tone: 'error', text: errorText(err) });
            }
          }}>
            <Input name="title" label="Title" defaultValue={data?.title} required />
            <Select name="kind" label="Kind" defaultValue={data?.kind ?? defaultKind}>
              {['LEGAL', 'PAGE', 'FAQ', 'BANNER', 'ARTICLE'].map((k) => <option key={k}>{k}</option>)}
            </Select>
            <Textarea label="Body (markdown: ## heading, - list, **bold**, [link](https://…))" value={current} onChange={(e) => setBody(e.target.value)} rows={18} />
            <Checkbox name="published" label="Published" defaultChecked={data?.published ?? false} />
            <Button type="submit">{t('common.save')}</Button>
          </form>
        </Card>
        <Card>
          <h2 className="mb-4 text-xs font-bold uppercase tracking-widest text-charcoal-600">Preview</h2>
          <Markdown source={current} />
        </Card>
      </div>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="content:write"><Suspense fallback={<Loading />}><ContentEditor /></Suspense></RequirePermission>;
}
