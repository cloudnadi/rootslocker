import type { Money } from './currency';
import type { PurchaseEntry, ShoppingRequestItem } from './types';

/** The purchases recorded against a request line, whether stored as a list or (older rows) as one unit-priced purchase. */
export function purchaseEntriesOf(item: Pick<ShoppingRequestItem, 'purchases' | 'purchase' | 'quantity'>): PurchaseEntry[] {
  if (item.purchases?.length) return item.purchases;
  const p = item.purchase;
  if (!p) return [];
  return [{ supplier: p.supplier, supplierOrderRef: p.supplierOrderRef, amount: { amount: p.unitPrice.amount * item.quantity, currency: p.unitPrice.currency }, purchasedAt: p.purchasedAt }];
}

/** What the line cost in total, across suppliers. */
export function purchaseTotalOf(item: Pick<ShoppingRequestItem, 'purchases' | 'purchase' | 'quantity'>): Money | undefined {
  const entries = purchaseEntriesOf(item);
  if (!entries.length) return undefined;
  return { amount: entries.reduce((sum, e) => sum + e.amount.amount, 0), currency: entries[0]!.amount.currency };
}

/** "BigBasket, Reliance Fresh" — the distinct suppliers of a line. */
export const purchaseSuppliersOf = (item: Pick<ShoppingRequestItem, 'purchases' | 'purchase' | 'quantity'>): string =>
  [...new Set(purchaseEntriesOf(item).map((e) => e.supplier))].join(', ');
