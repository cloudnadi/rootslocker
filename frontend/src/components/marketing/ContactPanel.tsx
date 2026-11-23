'use client';

import { DEFAULT_CONFIG, SUPPORT_CONTACT } from '@rootslocker/shared';
import { Card } from '@/components/ui';
import { t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';

/** Side panel on the Contact Us page: every way to reach the team, plus the registered address. */
export function ContactPanel() {
  const { config } = usePublicConfig();
  const address = config.business.registeredAddress;
  const showAddress = !!address && address !== DEFAULT_CONFIG.business.registeredAddress;
  const waHref = `https://wa.me/${SUPPORT_CONTACT.whatsappNumber}?text=${encodeURIComponent(t('contact.panel.whatsappHello'))}`;
  const row = 'grid gap-0.5';
  const dt = 'text-xs font-bold uppercase tracking-widest text-accent-700';
  return (
    <Card as="div" className="p-6">
      <h2 className="font-display text-2xl font-semibold text-navy-900">{t('contact.panel.title')}</h2>
      <dl className="mt-5 space-y-4 text-sm text-charcoal-800">
        <div className={row}>
          <dt className={dt}>{t('contact.panel.whatsapp')}</dt>
          <dd><a href={waHref} target="_blank" rel="noopener noreferrer" className="font-semibold text-navy-800 underline underline-offset-2">{t('contact.panel.whatsappOpen')} ({SUPPORT_CONTACT.phoneDisplay})</a></dd>
        </div>
        <div className={row}>
          <dt className={dt}>{t('contact.panel.phone')}</dt>
          <dd><a href={SUPPORT_CONTACT.phoneHref} className="font-semibold text-navy-800 underline underline-offset-2">{SUPPORT_CONTACT.phoneDisplay}</a></dd>
        </div>
        <div className={row}>
          <dt className={dt}>{t('contact.panel.email')}</dt>
          <dd><a href={`mailto:${SUPPORT_CONTACT.email}`} className="font-semibold text-navy-800 underline underline-offset-2">{SUPPORT_CONTACT.email}</a></dd>
        </div>
        <div className={row}>
          <dt className={dt}>{t('contact.panel.hours')}</dt>
          <dd>{SUPPORT_CONTACT.hours}</dd>
        </div>
        <div className={row}>
          <dt className={dt}>{t('contact.panel.reply')}</dt>
          <dd>{SUPPORT_CONTACT.replyTime.charAt(0).toUpperCase() + SUPPORT_CONTACT.replyTime.slice(1)}</dd>
        </div>
        {config.business.grievanceOfficerName && config.business.grievanceOfficerEmail && (
          <div className={row} data-testid="grievance-officer">
            <dt className={dt}>{t('contact.panel.grievance')}</dt>
            <dd>
              {config.business.grievanceOfficerName},{' '}
              <a href={`mailto:${config.business.grievanceOfficerEmail}`} className="font-semibold text-navy-800 underline underline-offset-2">{config.business.grievanceOfficerEmail}</a>
              <span className="mt-0.5 block text-xs text-muted">{t('contact.panel.grievanceNote')}</span>
            </dd>
          </div>
        )}
        {showAddress && (
          <div className={row}>
            <dt className={dt}>{t('contact.panel.address')}</dt>
            <dd>{config.business.legalName}<br />{address}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}
