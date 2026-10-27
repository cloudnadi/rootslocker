import { isLocalDevAuth } from '@/lib/env';
import { t } from '@/i18n';

export function LocalModeBanner() {
  if (!isLocalDevAuth) return null;
  return (
    <div className="bg-earth-clay px-4 py-1.5 text-center text-xs font-bold tracking-wide text-white" role="note">
      {t('common.localModeBanner')}
    </div>
  );
}
