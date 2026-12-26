import type { ShoppingRequestStatus } from './statuses';

/**
 * Money spent on the business. Internal records only: nothing here is ever shown to customers.
 * A cost is linked to the job it was incurred for (company overheads such as tape and boxes are a
 * separate ledger: see overheads.ts), so income and cost can be set side by side for each shopping request, shipment
 * and customer.
 */
export const EXPENSE_CATEGORIES = ['PERSONAL_SHOPPING', 'COURIER_FEE', 'COURIER_PACKING_FEE', 'PAYMENT_GATEWAY_FEE', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  PERSONAL_SHOPPING: 'Personal shopping (goods bought)',
  COURIER_FEE: 'Courier fee',
  COURIER_PACKING_FEE: 'Courier packing fee',
  PAYMENT_GATEWAY_FEE: 'Payment gateway fee',
  OTHER: 'Other',
};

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

/** A shopping request whose goods are in a shipment. */
export interface LinkedShoppingRequest {
  id: string;
  requestNumber: string;
  status: ShoppingRequestStatus;
  /** Its items that are in this shipment. */
  itemNames: string[];
  /** Other shipments (not cancelled) carrying more of the same request. */
  otherShipments: { id: string; shipmentNumber: string }[];
}

/** One part of a shipment's combined margin: the shipment itself, or a shopping request in it. */
export interface CombinedPart extends CostingFigures {
  jobType: ExpenseJobType;
  jobId: string;
  jobNumber: string;
  /** Paid for, but no cost recorded: the margin reads better than it is. */
  costMissing: boolean;
  otherShipments: { id: string; shipmentNumber: string }[];
}

/**
 * A shipment together with the shopping requests whose goods it carries. A request split over several shipments is
 * counted in full on each of them, so combined figures of different shipments must not be added up.
 */
export interface CombinedCosting extends CostingFigures {
  parts: CombinedPart[];
}
