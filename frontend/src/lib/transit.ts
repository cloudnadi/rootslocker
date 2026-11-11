import { TRANSIT_ESTIMATES, type ShippingServiceType } from '@rootslocker/shared';
import { t } from '@/i18n';

/** "3–7 business days, potentially longer" / "3–7 business days" from the shared transit configuration. */
export function transitLabel(type: ShippingServiceType) {
  return transitRangeLabel(TRANSIT_ESTIMATES[type]);
}

/** Label for a specific transit range (e.g. a rate card's own "6–10 business days"). */
export function transitRangeLabel(tr: { min: number; max: number; unit: 'weeks' | 'businessDays'; mayBeLonger: boolean }) {
  return t(`site.calc.transitValue.${tr.unit}`, { min: tr.min, max: tr.max }) + (tr.mayBeLonger ? t('site.calc.transitLonger') : '');
}
