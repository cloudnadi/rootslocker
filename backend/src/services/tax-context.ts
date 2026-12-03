import { customerLocation, type CustomerLocation, type GiftOrder, type QuotationSubject, type TaxContext, type TransactionType } from '@rootslocker/shared';
import type { Deps } from './context';

/**
 * Where a customer is for GST: their country, and for a customer in India the state of their address on record
 * (default home address, else any address in their country). The place of supply of most fees follows it.
 */
export async function customerTaxLocation(deps: Deps, userId: string): Promise<{ location: CustomerLocation; address?: string }> {
  const [profile, addresses] = await Promise.all([deps.repos.users.getOrThrow(userId, 'Profile'), deps.repos.addresses.listAllByOwner(userId)]);
  const home = addresses.find((a) => a.isDefault && a.country === profile.country) ?? addresses.find((a) => a.country === profile.country);
  return {
    location: customerLocation(profile.country, home?.region),
    ...(home ? { address: [home.line1, home.line2, home.city, home.region, home.postalCode].filter(Boolean).join(', ') } : {}),
  };
}

const GOODS_TRANSACTIONS: readonly TransactionType[] = ['STORE_ORDER', 'GIFT_HAMPER'];
const GOODS_SUBJECTS: readonly QuotationSubject[] = ['STORE_ORDER', 'GIFT_ORDER'];

/**
 * What decides each line's GST for an order or quotation: the customer's location, whether its products are goods we
 * sell (Shop, hampers) rather than bought for the customer (Personal Shopper), and where a hamper is delivered.
 */
export async function taxContextFor(
  deps: Deps,
  userId: string,
  opts: { transactionType?: TransactionType; subjectType?: QuotationSubject; subjectId?: string; gift?: GiftOrder },
): Promise<TaxContext> {
  const { location } = await customerTaxLocation(deps, userId);
  const goods = (!!opts.transactionType && GOODS_TRANSACTIONS.includes(opts.transactionType)) || (!!opts.subjectType && GOODS_SUBJECTS.includes(opts.subjectType));
  let gift = opts.gift;
  if (!gift && opts.subjectType === 'GIFT_ORDER' && opts.subjectId) gift = await deps.repos.giftOrders.get(opts.subjectId);
  return {
    customer: location,
    ...(goods ? { goods } : {}),
    ...(gift ? { deliveryTo: customerLocation(gift.recipient.country, gift.recipient.region) } : {}),
  };
}
