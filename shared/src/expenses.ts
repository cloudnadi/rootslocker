/**
 * Money spent on the business. Internal records only: nothing here is ever shown to customers.
 * A cost is either general (no job: overheads such as tape and boxes) or linked to the job it was
 * incurred for, so income and cost can be set side by side for each shopping request, shipment
 * and customer.
 */
export const EXPENSE_CATEGORIES = ['PERSONAL_SHOPPING', 'SUPPLIES', 'COURIER_FEE', 'COURIER_PACKING_FEE', 'PAYMENT_GATEWAY_FEE', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  PERSONAL_SHOPPING: 'Personal shopping (goods bought)',
  SUPPLIES: 'Purchases (tapes, packing materials and so on)',
  COURIER_FEE: 'Courier fee',
  COURIER_PACKING_FEE: 'Courier packing fee',
  PAYMENT_GATEWAY_FEE: 'Payment gateway fee',
  OTHER: 'Other',
};

/** Supplies are bought in bulk and used across many orders, so they are overhead, never a single job's cost. */
export const OVERHEAD_ONLY_CATEGORIES: readonly ExpenseCategory[] = ['SUPPLIES'];

export const EXPENSE_JOB_TYPES = ['SHOPPING_REQUEST', 'SHIPMENT', 'GIFT_ORDER'] as const;
export type ExpenseJobType = (typeof EXPENSE_JOB_TYPES)[number];
export const EXPENSE_JOB_LABELS: Record<ExpenseJobType, string> = { SHOPPING_REQUEST: 'Shopping request', SHIPMENT: 'Shipment', GIFT_ORDER: 'Gift order' };

export interface Expense {
  id: string;
  category: ExpenseCategory;
  /** Paise. */
  amountInr: number;
  /** The day the money was spent (YYYY-MM-DD). */
  spentOn: string;
  description: string;
  /** Optional: supplier invoice, courier tracking number. */
  reference?: string;
  /** The job this cost belongs to; absent = a general business cost. The customer is taken from the job. */
  jobType?: ExpenseJobType;
  jobId?: string;
  jobNumber?: string;
  customerId?: string;
  customerLockerId?: string;
  customerName?: string;
  /** The staff member who recorded it. */
  recordedBy: string;
  recordedByEmail?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

/** Income, cost and margin for one job or one customer (INR paise). */
export interface CostingFigures {
  incomeInr: number;
  costInr: number;
  marginInr: number;
  /** Margin as a percentage of income; absent when there is no income. */
  marginPercent?: number;
}
