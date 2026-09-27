import { z } from 'zod';
import type { ContentPage } from '@rootslocker/shared';
import { notFound } from '../lib/errors';
import { parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

/** Pages editable by administrators without code changes. */
export const MANAGED_SLUGS = [
  'terms',
  'privacy',
  'shipping-policy',
  'refund-policy',
  'cancellation-policy',
  'restricted-products',
  'customs-duties',
  'personal-shopping-terms',
  'locker-terms',
  'data-processing',
  'faq',
  'home-banner',
] as const;

const slug = z.string().regex(/^[a-z0-9-]{2,80}$/);

export const contentInput = z.object({
  kind: z.enum(['LEGAL', 'PAGE', 'FAQ', 'BANNER', 'ARTICLE']),
  title: requiredText(200),
  body: text(50_000),
  published: z.boolean(),
  locale: z.enum(['en', 'ja', 'hi', 'ml']).default('en'),
});

const key = (s: string, locale: string) => (locale === 'en' ? s : `${s}.${locale}`);

export async function getPublishedContent(deps: Deps, s: string, locale = 'en') {
  parse(slug, s);
  const page = (await deps.repos.content.get(key(s, locale))) ?? (await deps.repos.content.get(s));
  if (!page || !page.published) throw notFound('Page');
  return { slug: page.slug, title: page.title, body: page.body, kind: page.kind, updatedAt: page.updatedAt };
}

export async function listContent(deps: Deps) {
  return (await deps.repos.content.listAll({ limit: 200 })).items;
}

export async function upsertContent(deps: Deps, s: string, input: unknown, actor: AdminActor) {
  parse(slug, s);
  const data = parse(contentInput, input);
  const id = key(s, data.locale);
  const existing = await deps.repos.content.get(id);
  const now = deps.clock.now().toISOString();
  const page: ContentPage = existing
    ? { ...existing, ...data, updatedBy: actor.id }
    : { ...data, id, slug: s, updatedBy: actor.id, createdAt: now, updatedAt: now, version: 1 };
  const saved = existing ? await deps.repos.content.save(page) : await deps.repos.content.create(page);
  await audit(deps, actor, existing ? 'content.updated' : 'content.created', { type: 'CONTENT', id }, existing && { title: existing.title, published: existing.published, bodyLength: existing.body.length }, { title: saved.title, published: saved.published, bodyLength: saved.body.length });
  return saved;
}
