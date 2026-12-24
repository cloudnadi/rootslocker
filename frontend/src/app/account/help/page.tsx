import Link from 'next/link';
import { SUPPORT_CONTACT } from '@rootslocker/shared';
import { Card, LinkButton, PageHeader } from '@/components/ui';
import { StorageText } from '@/components/site/StorageText';
import { messages, t } from '@/i18n';

type Item = { q: string; a: string; link?: { label: string; href: string } };

export const metadata = { title: 'Help' };

export default function HelpPage() {
  const quick = messages<{ title: string; text: string; href: string; cta: string }[]>('help.quick');
  const groups = messages<{ title: string; items: Item[] }[]>('help.groups');
  const wa = `https://wa.me/${SUPPORT_CONTACT.whatsappNumber}`;
  return (
    <>
      <PageHeader title={t('help.title')} intro={t('help.intro')} />

      <section aria-labelledby="help-quick" className="mb-10">
        <h2 id="help-quick" className="mb-3 text-sm font-bold uppercase tracking-widest text-accent-700">{t('help.quickTitle')}</h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {quick.map((q) => (
            <li key={q.href}>
              <Card as="div" className="flex h-full flex-col p-5">
                <h3 className="font-bold text-navy-900">{q.title}</h3>
                <p className="mt-1 flex-1 text-sm text-charcoal-700">{q.text}</p>
                <Link href={q.href} className="mt-4 text-sm font-bold text-navy-800 underline underline-offset-2">{q.cta} →</Link>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <h2 className="mb-3 text-sm font-bold uppercase tracking-widest text-accent-700">{t('help.topicsTitle')}</h2>
      <div className="space-y-8">
        {groups.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="mb-3 font-display text-xl font-semibold text-navy-900">{g.title}</h3>
            <div className="max-w-3xl space-y-3">
              {g.items.map((i) => (
                <details key={i.q} className="group rounded-2xl border border-line bg-white p-5 open:shadow-card">
                  <summary className="cursor-pointer list-none font-semibold text-charcoal-900 marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center justify-between gap-4">
                      {i.q}
                      <span className="text-xl text-accent-700 transition group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
                    </span>
                  </summary>
                  <p className="mt-3 leading-relaxed text-charcoal-800"><StorageText template={i.a} /></p>
                  {i.link && <p className="mt-3"><Link href={i.link.href} className="text-sm font-bold text-navy-800 underline underline-offset-2">{i.link.label} →</Link></p>}
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>

      <Card as="section" className="mt-10 max-w-3xl p-6">
        <h2 className="font-display text-xl font-semibold text-navy-900">{t('help.contactTitle')}</h2>
        <p className="mt-2 text-sm text-charcoal-800">{t('help.contactReply', { reply: SUPPORT_CONTACT.replyTime, hours: SUPPORT_CONTACT.hours })}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <LinkButton href="/account/support/new/" variant="accent">{t('help.contactTicket')}</LinkButton>
          <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-full border border-navy-800 px-5 py-2.5 text-sm font-semibold text-navy-800 hover:bg-navy-800/5">{t('help.contactWhatsapp')}</a>
        </div>
      </Card>
    </>
  );
}
