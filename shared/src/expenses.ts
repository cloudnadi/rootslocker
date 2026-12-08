/** Money staff spend on the business's behalf, recorded so the dashboard can show where it goes. */
export const EXPENSE_CATEGORIES = ['PERSONAL_SHOPPING', 'SUPPLIES', 'COURIER_FEE', 'COURIER_PACKING_FEE'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  PERSONAL_SHOPPING: 'Personal shopping',
  SUPPLIES: 'Purchases (tapes, packing materials and so on)',
  COURIER_FEE: 'Courier fee',
  COURIER_PACKING_FEE: 'Courier packing fee',
};

export interface Expense {
  id: string;
  category: ExpenseCategory;
  /** Paise. */
  amountInr: number;
  /** The day the money was spent (YYYY-MM-DD). */
  spentOn: string;
  description: string;
  /** Set when the cost belongs to one customer (their locker ID is how staff pick them); absent = a general business cost. */
  customerId?: string;
  customerLockerId?: string;
  customerName?: string;
  /** Optional: shipment or request number, courier tracking number. */
  reference?: string;
  /** The staff member who recorded it. */
  recordedBy: string;
  recordedByEmail?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}
