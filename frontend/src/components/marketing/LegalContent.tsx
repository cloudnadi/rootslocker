'use client';

import { useEffect, useState } from 'react';
import { Alert, Loading } from '@/components/ui';
import { Markdown } from '@/components/ui/Markdown';
import { t } from '@/i18n';
import { api } from '@/lib/api';
import { date } from '@/lib/format';

interface Page {
  title: string;
  body: string;
  updatedAt: string;
}

/**
 * A legal page. `initial` is the text saved at build time, so it is in the first HTML (and readable
 * without JavaScript); the browser then asks the API for the current version, so an administrator's
 * edit appears without a rebuild. Without a snapshot the page loads in the browser as before.
 */
export function LegalContent({ slug, initial }: { slug: string; initial?: Page }) {
  const [page, setPage] = useState<Page | undefined>(initial);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api<Page>(`/public/content/${slug}`, { realm: 'public' }).then(
      (p) => live && setPage(p),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [slug]);
  if (!page) return failed ? <Alert>{t('legal.unavailable')}</Alert> : <Loading />;
  return (
    <article>
      <p className="mb-6 text-sm text-charcoal-600">{t('legal.lastUpdated', { date: date(page.updatedAt) })}</p>
      <Markdown source={page.body} />
    </article>
  );
}
