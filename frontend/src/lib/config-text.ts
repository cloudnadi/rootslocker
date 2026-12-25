import { DEFAULT_CONFIG, shippingHandlingFor, type PlatformConfig } from '@rootslocker/shared';
import { inrShort } from './format';

type TextSettings = Pick<
  PlatformConfig,
  | 'freeStorageDays'
  | 'storageFeePerDayInr'
  | 'packagingFeeInr'
  | 'shippingHandlingFeePct'
  | 'shippingHandlingFeeMinInr'
  | 'personalShoppingFeePct'
  | 'minimumServiceFeeInr'
  | 'repackFeeInr'
  | 'fragileProtectionPerItemInr'
  | 'giftPackagingFromInr'
  | 'personalShopperPriceTolerancePct'
  | 'quotationValidityDays'
> & { carriers: Pick<PlatformConfig['carriers'][number], 'code' | 'shippingHandlingFeePct'>[]; feeGstPct: number };

/** For text rendered at build time (FAQ structured data, search descriptions), before the live settings are known. */
const DEFAULTS: TextSettings = { ...DEFAULT_CONFIG, feeGstPct: DEFAULT_CONFIG.gst.defaultRatePct };

/** Values for the placeholders in page text, so fees and policies are never typed into the copy. */
export function configVars(c: TextSettings = DEFAULTS) {
  // India Post's own handling % comes with its carrier; until carriers have loaded, use the default one.
  const carriers = c.carriers.some((x) => x.code === 'INDIA_POST') ? c.carriers : DEFAULTS.carriers;
  return {
    storageDays: String(c.freeStorageDays),
    storageFee: inrShort(c.storageFeePerDayInr),
    forwardingFee: inrShort(c.packagingFeeInr),
    indiaPostPct: String(shippingHandlingFor({ ...c, carriers }, 'INDIA_POST').pct),
    handlingMin: inrShort(c.shippingHandlingFeeMinInr),
    shopperPct: String(c.personalShoppingFeePct),
    shopperMin: inrShort(c.minimumServiceFeeInr),
    repackFee: inrShort(c.repackFeeInr),
    fragileFee: inrShort(c.fragileProtectionPerItemInr),
    giftFee: inrShort(c.giftPackagingFromInr),
    priceTolerance: String(c.personalShopperPriceTolerancePct ?? DEFAULTS.personalShopperPriceTolerancePct),
    quotationDays: String(c.quotationValidityDays),
    gstPct: String(c.feeGstPct),
  };
}

/** Fills the settings placeholders and leaves any other placeholder alone. */
export function fillConfig(text: string, c?: TextSettings): string {
  const vars: Record<string, string> = configVars(c);
  return text.replace(/\{\{(\w+)\}\}/g, (match, name: string) => vars[name] ?? match);
}
