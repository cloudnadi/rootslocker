import Link from 'next/link';
import type { ShipTopicPage } from '@rootslocker/shared';
import { topicCopy } from '@/lib/ship-topic-copy';
import { StatusBadge } from './ShipCheckResult';

/**
 * Links to published "Can I send X to Y?" pages, each with its verdict. Renders nothing when there are none, so an
 * unverified topic never gets a link. `label` "product" shows only the product (for a list about one country).
 */
export function TopicLinks({ pages, title, intro, label = 'full', testId = 'ship-topic-links', headingLevel = 2 }: {
  pages: ShipTopicPage[]; title?: string; intro?: string; label?: 'full' | 'product'; testId?: string; headingLevel?: 2 | 3;
}) {
  if (!pages.length) return null;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section data-testid={testId} aria-label={title ? undefined : 'Common questions'}>
      {title && <Heading className="font-display text-xl font-bold text-navy-900 sm:text-2xl">{title}</Heading>}
      {intro && <p className="mt-2 text-sm text-charcoal-700">{intro}</p>}
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {pages.map((p) => {
          const c = topicCopy(p.topic);
          return (
            <li key={p.topic.slug}>
              <Link
                href={`/can-i-ship-this/${p.topic.slug}/`}
                data-testid={`topic-link-${p.topic.slug}`}
                className="flex h-full items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3 text-sm font-semibold text-navy-900 transition hover:border-navy-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800"
              >
                <span>{label === 'product' ? c.productLabel : c.linkLabel}</span>
                <StatusBadge status={p.result.status} short />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
