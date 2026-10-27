import type { PlatformConfig } from './config';
import type { QuotationLine } from './types';

/**
 * LOCAL (within India) gift price: hamper × quantity + flat delivery fee from configuration.
 * INTERNATIONAL gifts are not priced here — shipping is quoted after eligibility checks.
 * Used by both the checkout preview and the server so they can never disagree.
 */
export function priceLocalGift(
  unitPriceInr: number,
  quantity: number,
  config: Pick<PlatformConfig, 'giftLocalDeliveryFeeInr'>,
): { lines: QuotationLine[]; totalInr: number } {
  const lines: QuotationLine[] = [
    { code: 'PRODUCT', label: `Gift hamper × ${quantity}`, amount: unitPriceInr * quantity },
    { code: 'DOMESTIC_SHIPPING', label: 'Delivery within India', amount: config.giftLocalDeliveryFeeInr },
  ];
  return { lines, totalInr: lines.reduce((s, l) => s + l.amount, 0) };
}

/** Earliest date (YYYY-MM-DD) a gift can be delivered, given the preparation lead time. */
export function earliestGiftDate(now: Date, minLeadDays: number): string {
  return new Date(now.getTime() + minLeadDays * 86_400_000).toISOString().slice(0, 10);
}
