'use client';

import { usePathname } from 'next/navigation';
import { t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';
import { whatsappHref } from '@/lib/site';

/** Where the floating button must not appear: the account's checkout and payment steps, and the staff area. */
const HIDDEN_PREFIXES = ['/account/payments', '/account/quotations/view', '/account/shipments/new', '/account/gifts/new', '/admin', '/login', '/register', '/forgot-password', '/dev-login'];

export function showWhatsApp(pathname: string) {
  return !HIDDEN_PREFIXES.some((p) => pathname.startsWith(p));
}

/** A floating "Chat on WhatsApp" button (wa.me with a prefilled message), on every public page. */
export function WhatsAppButton() {
  const pathname = usePathname();
  const { config } = usePublicConfig();
  const number = config.shipCheck.whatsappNumber;
  if (!number || !showWhatsApp(pathname)) return null;
  return (
    <a
      href={whatsappHref(number, t('site.trust.whatsappMessage'))}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${t('site.trust.whatsappLabel')} (opens in a new tab)`}
      data-testid="whatsapp-button"
      className={`fixed right-4 z-30 ${pathname.startsWith('/account') ? 'bottom-20 md:bottom-6' : 'bottom-4 sm:bottom-6'} flex h-14 w-14 items-center justify-center rounded-full bg-[#1f7a4d] text-white shadow-card transition hover:bg-[#186540] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800 sm:right-6`}
    >
      <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true" fill="currentColor">
        <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.6.1a6.700 6.700 0 0 1-3.300-2.900c-.2-.4.200-.4.700-1.300.1-.1 0-.3 0-.4l-.8-1.800c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.200 5.200 5.200 0 0 0 1.100 2.800 11.900 11.900 0 0 0 4.600 4.100c1.700.7 2.400.8 3.200.7a2.700 2.700 0 0 0 1.800-1.300 2.200 2.200 0 0 0 .2-1.300c-.1-.1-.3-.2-.6-.3z" />
      </svg>
    </a>
  );
}
