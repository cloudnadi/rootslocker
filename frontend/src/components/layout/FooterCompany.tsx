'use client';

import { COMPANY_REGISTRATION } from '@rootslocker/shared';
import Link from 'next/link';
import { t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';
import { contactHref, isConfigured } from '@/lib/site';
import { whatsappHref } from '@/lib/site';

/** Company name, registered address (from the same admin setting as the Terms) and WhatsApp, for the footer. */
export function FooterCompany() {
  const { config } = usePublicConfig();
  const { legalName, registeredAddress } = config.business;
  const wa = config.shipCheck.whatsappNumber;
  return (
    <div className="mt-5 space-y-1 text-sm text-mist-200">
      <p className="font-semibold text-mist-50">{legalName}</p>
      {isConfigured(registeredAddress) && <p>{t('site.trust.registeredAddress')}: {registeredAddress}</p>}
      <p>CIN: {COMPANY_REGISTRATION.cin}</p>
      <p className="flex flex-wrap gap-x-4">
        <Link className="text-mist-200 hover:text-white hover:underline" href={contactHref()}>{t('site.footer.contact')}</Link>
        {wa && <a className="text-mist-200 hover:text-white hover:underline" href={whatsappHref(wa, t('site.trust.whatsappMessage'))} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
      </p>
    </div>
  );
}
