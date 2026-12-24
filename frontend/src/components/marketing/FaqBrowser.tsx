'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@/i18n';
import { useDestinationsText } from '@/components/site/DestinationsText';
import { faqSlug, filterFaq, type FaqItem } from '@/lib/faq';
import { usePublicConfig } from '@/lib/public-config';
import { fillStorage } from '@/lib/storage-policy';

interface Group {
  id: string;
  title: string;
}

/**
 * The FAQ: questions in groups, a search box, and a link for every question (#question-slug).
 * Server-rendered with everything collapsed; the browser opens the question a link points to.
 */
export function FaqBrowser({ groups, items: rawItems }: { groups: Group[]; items: FaqItem[] }) {
  const { fill } = useDestinationsText();
  const { config } = usePublicConfig();
  const items = useMemo(() => rawItems.map((i) => ({ ...i, a: fillStorage(fill(i.a), config) })), [rawItems, fill, config]);
  const [query, setQuery] = useState('');
  const [openSlug, setOpenSlug] = useState<string>();
  const searchRef = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => filterFaq(items, query), [items, query]);
  const searching = query.trim() !== '';

  // Open and scroll to the question named in the address (on arrival and when the fragment changes).
  useEffect(() => {
    const go = () => {
      const slug = decodeURIComponent(window.location.hash.slice(1));
      if (!slug) return;
      setQuery('');
      setOpenSlug(slug);
      requestAnimationFrame(() => document.getElementById(slug)?.scrollIntoView({ block: 'start' }));
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);

  const status = !searching ? '' : shown.length === 0 ? t('faq.search.none', { query: query.trim() }) : shown.length === 1 ? t('faq.search.one', { query: query.trim() }) : t('faq.search.results', { count: shown.length, query: query.trim() });

  return (
    <div>
      <div className="mb-8 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="faq-search" className="sr-only">{t('faq.search.label')}</label>
        <input
          ref={searchRef}
          id="faq-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('faq.search.placeholder')}
          autoComplete="off"
          className="w-full rounded-full border border-charcoal-900/20 bg-white px-5 py-3 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy-800"
        />
        {searching && (
          <button type="button" onClick={() => { setQuery(''); searchRef.current?.focus(); }} className="shrink-0 rounded-full px-4 py-3 text-sm font-semibold text-navy-800 underline underline-offset-2">
            {t('faq.search.clear')}
          </button>
        )}
      </div>
      <p role="status" aria-live="polite" className="mb-6 min-h-[1.25rem] text-sm text-charcoal-700" data-testid="faq-status">{status}</p>

      <nav aria-label={t('faq.title')} className={searching ? 'hidden' : 'mb-10'}>
        <ul className="flex flex-wrap gap-2">
          {groups.map((g) => (
            <li key={g.id}><a href={`#group-${g.id}`} className="inline-block rounded-full border border-charcoal-900/15 bg-white px-4 py-2 text-sm font-semibold text-charcoal-900 hover:bg-navy-800/5">{g.title}</a></li>
          ))}
        </ul>
      </nav>

      <div className="space-y-12">
        {groups.map((g) => {
          const list = shown.filter((i) => i.g === g.id);
          if (!list.length) return null;
          return (
            <section key={g.id} id={`group-${g.id}`} aria-labelledby={`group-${g.id}-title`} className="scroll-mt-24">
              <h2 id={`group-${g.id}-title`} className="mb-4 font-display text-2xl font-semibold text-navy-900">{g.title}</h2>
              <div className="space-y-3">
                {list.map((i) => {
                  const slug = faqSlug(i.q);
                  const open = searching ? true : openSlug === slug;
                  return (
                    <details
                      key={slug}
                      id={slug}
                      open={open || undefined}
                      onToggle={(e) => { if (!searching) setOpenSlug((e.currentTarget as HTMLDetailsElement).open ? slug : (cur) => (cur === slug ? undefined : cur)); }}
                      className="group scroll-mt-24 rounded-2xl border border-charcoal-900/10 bg-white p-5 open:shadow-card"
                    >
                      <summary className="cursor-pointer list-none font-bold text-charcoal-950 marker:hidden [&::-webkit-details-marker]:hidden">
                        <span className="flex items-center justify-between gap-4">
                          {i.q}
                          <span className="text-accent-700 transition group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
                        </span>
                      </summary>
                      <p className="mt-3 text-charcoal-700">{i.a}</p>
                      <p className="mt-3 text-sm"><a href={`#${slug}`} className="font-semibold text-navy-800 underline underline-offset-2" aria-label={`${t('faq.linkLabel')}: ${i.q}`}>{t('faq.linkLabel')}</a></p>
                    </details>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
