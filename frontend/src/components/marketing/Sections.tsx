import Link from 'next/link';
import type { ReactNode } from 'react';
import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';

export function Section({ title, intro, children, tone = 'light', id }: { title?: string; intro?: string; children: ReactNode; tone?: 'light' | 'cream' | 'dark'; id?: string }) {
  const bg = tone === 'dark' ? 'bg-charcoal-900 text-ivory-100' : tone === 'cream' ? 'bg-ivory-100' : 'bg-ivory-50';
  return (
    <section id={id} className={bg}>
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-20">
        {title && <h2 className={`max-w-3xl font-serif text-3xl font-semibold sm:text-4xl ${tone === 'dark' ? 'text-ivory-50' : 'text-charcoal-950'}`}>{title}</h2>}
        {intro && <p className={`mt-3 max-w-2xl text-lg ${tone === 'dark' ? 'text-ivory-300' : 'text-charcoal-600'}`}>{intro}</p>}
        <div className={title || intro ? 'mt-10' : ''}>{children}</div>
      </div>
    </section>
  );
}

const ICONS: Record<string, ReactNode> = {
  personalShopper: <path d="M6 8h12l-1 12H7L6 8zm3 0V6a3 3 0 0 1 6 0v2" />,
  locker: <path d="M5 10h14v10H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3" />,
  consolidation: <path d="M3 8l9-4 9 4-9 4-9-4zm0 0v8l9 4 9-4V8M12 12v8" />,
  collections: <path d="M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.5-.8z" />,
};

const SERVICES = [
  { key: 'personalShopper', href: '/personal-shopper/' },
  { key: 'locker', href: '/india-locker/' },
  { key: 'consolidation', href: '/account/locker/' },
  { key: 'collections', href: '/shop/' },
] as const;

export function ServiceCards() {
  return (
    <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {SERVICES.map((s) => (
        <li key={s.key} className="group flex flex-col rounded-3xl border border-charcoal-900/10 bg-white p-6 shadow-card transition hover:-translate-y-0.5 hover:border-gold-400">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-charcoal-900 text-gold-400">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              {ICONS[s.key]}
            </svg>
          </span>
          <h3 className="mt-5 text-lg font-bold text-charcoal-950">{t(`services.${s.key}.title`)}</h3>
          <p className="mt-2 flex-1 text-sm text-charcoal-600">{t(`services.${s.key}.text`)}</p>
          <Link href={s.href} className="mt-5 inline-flex items-center gap-1 text-sm font-bold text-gold-700 group-hover:text-charcoal-900">
            {t(`services.${s.key}.cta`)} <span aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function HowItWorksSteps() {
  const steps = messages<{ title: string; text: string }[]>('howItWorks.steps');
  return (
    <ol className="grid gap-6 md:grid-cols-5">
      {steps.map((s, i) => (
        <li key={s.title} className="relative rounded-3xl border border-charcoal-900/10 bg-white p-6">
          <span className="font-serif text-4xl font-semibold text-gold-500" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
          <h3 className="mt-3 font-bold text-charcoal-950">
            <span className="sr-only">Step {i + 1}: </span>
            {s.title}
          </h3>
          <p className="mt-2 text-sm text-charcoal-600">{s.text}</p>
        </li>
      ))}
    </ol>
  );
}

export function TrustGrid() {
  const items = messages<{ title: string; text: string }[]>('home.trust');
  return (
    <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((i) => (
        <li key={i.title} className="border-t-2 border-gold-400 pt-5">
          <h3 className="font-bold text-ivory-50">{i.title}</h3>
          <p className="mt-2 text-sm text-ivory-300">{i.text}</p>
        </li>
      ))}
    </ul>
  );
}

export function CtaBand() {
  return (
    <section className="bg-gold-100">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center">
        <h2 className="max-w-2xl font-serif text-2xl font-semibold text-charcoal-950 sm:text-3xl">{t('home.closingTitle')}</h2>
        <LinkButton href="/register/" className="px-7 py-3 text-base">{t('home.closingCta')}</LinkButton>
      </div>
    </section>
  );
}

export function SimplePage({ title, intro, children }: { title: string; intro?: string; children?: ReactNode }) {
  return (
    <>
      <section className="bg-ivory-100">
        <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:py-20">
          <h1 className="font-serif text-4xl font-semibold text-charcoal-950 sm:text-5xl">{title}</h1>
          {intro && <p className="mt-5 text-lg text-charcoal-700">{intro}</p>}
        </div>
      </section>
      {children && <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">{children}</div>}
    </>
  );
}

export function CheckList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-3">
      {items.map((i) => (
        <li key={i} className="flex gap-3">
          <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-charcoal-900 text-[10px] text-gold-400" aria-hidden="true">✓</span>
          <span className="text-charcoal-800">{i}</span>
        </li>
      ))}
    </ul>
  );
}
