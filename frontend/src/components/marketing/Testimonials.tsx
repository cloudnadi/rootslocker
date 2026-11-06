import { SiteSection } from '@/components/site/Landing';

export interface Testimonial {
  quote: string;
  name: string;
  /** Where they ship to, e.g. "Tokyo, Japan". */
  place?: string;
}

/**
 * Ready for real customer testimonials. It renders nothing until it is given some, so the site never
 * shows invented reviews. Add only quotes a customer has given us permission to publish.
 */
export function Testimonials({ items, title }: { items: Testimonial[]; title: string }) {
  if (!items.length) return null;
  return (
    <SiteSection id="testimonials" title={title} tone="tint">
      <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {items.map((x) => (
          <li key={x.name} className="rounded-3xl border border-line bg-white p-6">
            <blockquote className="text-charcoal-900">“{x.quote}”</blockquote>
            <p className="mt-4 text-sm font-semibold text-navy-900">{x.name}{x.place ? <span className="font-normal text-muted"> · {x.place}</span> : null}</p>
          </li>
        ))}
      </ul>
    </SiteSection>
  );
}
