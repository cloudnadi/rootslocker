import { LogoMark } from '@/components/brand/Logo';
import { t } from '@/i18n';

/** What the recipient's greeting card will look like. Text is rendered as plain text (escaped). */
export function GiftCardPreview({ to, message, from, occasion }: { to: string; message: string; from: string; occasion?: string }) {
  return (
    <figure aria-label={t('gifts.account.preview')} className="rounded-2xl border border-accent-300 bg-mist-50 p-6 text-center shadow-card">
      <LogoMark className="mx-auto h-10 w-auto" />
      {occasion && <p className="mt-3 font-display text-xl italic text-[#6B1F1F]">{occasion}</p>}
      <p className="mt-3 text-sm text-charcoal-600">{to ? `Dear ${to},` : ''}</p>
      <p className="mt-2 min-h-12 whitespace-pre-line font-display text-lg text-charcoal-900">{message || '…'}</p>
      <p className="mt-3 text-sm font-semibold text-charcoal-800">{from ? `— ${from}` : ''}</p>
    </figure>
  );
}
