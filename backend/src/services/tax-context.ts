import { customerLocation, type Address, type CustomerLocation, type GiftOrder, type QuotationSubject, type TaxContext, type TransactionType } from '@rootslocker/shared';
import type { Deps } from './context';
import { billingAddressOf } from './profile';

/**
 * Where a customer is for GST, and the address that goes on their invoice: always their registered billing address
 * (their shipping addresses and RootsLocker's own address are never used). The place of supply of most fees follows its
 * country, and for India its state. A customer with no billing address yet falls back to their profile country.
 */
export async function customerTaxLocation(deps: Deps, userId: string): Promise<{ location: CustomerLocation; address?: string; billing?: Address }> {
  const [profile, addresses] = await Promise.all([deps.repos.users.getOrThrow(userId, 'Profile'), deps.repos.addresses.listAllByOwner(userId)]);
  const billing = billingAddressOf(addresses);
  return {
    location: customerLocation(billing?.country ?? profile.country, billing?.region),
    ...(billing ? { address: [billing.line1, billing.line2, billing.city, billing.region, billing.postalCode].filter(Boolean).join(', '), billing } : {}),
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
