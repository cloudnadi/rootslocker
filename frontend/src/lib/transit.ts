import { TRANSIT_ESTIMATES, type ShippingServiceType } from '@rootslocker/shared';
import { t } from '@/i18n';

/** "1–3 weeks, potentially longer" / "3–7 business days" from the shared transit configuration. */
export function transitLabel(type: ShippingServiceType) {
  const tr = TRANSIT_ESTIMATES[type];
  return t(`site.calc.transitValue.${tr.unit}`, { min: tr.min, max: tr.max }) + (tr.mayBeLonger ? t('site.calc.transitLonger') : '');
}
