/**
 * Staff expense claims: money a staff member spent out of pocket (travel, fuel, ...) and asks to be
 * reimbursed. Submitted, then approved or rejected by Finance, then paid. Internal records only.
 * A claim may name the customer order it was for (e.g. a pickup trip); once approved it then counts
 * towards that order's cost.
 */
export const CLAIM_CATEGORIES = ['TRAVEL', 'FUEL', 'ACCOMMODATION', 'FOOD', 'PHONE', 'OTHER'] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];
export const CLAIM_CATEGORY_LABELS: Record<ClaimCategory, string> = {
  TRAVEL: 'Travel (bus, train, taxi, auto)',
  FUEL: 'Fuel',
  ACCOMMODATION: 'Accommodation',
  FOOD: 'Food on duty',
  PHONE: 'Phone & data',
  OTHER: 'Other',
};

export const CLAIM_STATUSES = ['SUBMITTED', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];
export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = { SUBMITTED: 'Awaiting approval', APPROVED: 'Approved, to be paid', REJECTED: 'Rejected', PAID: 'Paid', CANCELLED: 'Withdrawn' };
/** Statuses that count as a cost to the business. */
export const CLAIM_COST_STATUSES: readonly ClaimStatus[] = ['APPROVED', 'PAID'];

export interface ClaimReceipt {
  id: string;
  s3Key: string;
  contentType: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface StaffClaim {
  id: string;
  /** Human reference such as CLM-7K3M9Q. */
  claimNumber: string;
  status: ClaimStatus;
  /** The staff member claiming. */
  claimantId: string;
  claimantEmail?: string;
  category: ClaimCategory;
  /** Paise. */
  amountInr: number;
  spentOn: string;
  description: string;
  /** Travel and fuel: distance covered, for the record. */
  distanceKm?: number;
  /** The customer order this was for, when it was. */
  jobType?: 'SHOPPING_REQUEST' | 'SHIPMENT' | 'GIFT_ORDER';
  jobId?: string;
  jobNumber?: string;
  customerId?: string;
  customerLockerId?: string;
  customerName?: string;
  receipts: ClaimReceipt[];
  decidedBy?: string;
  decidedByEmail?: string;
  decidedAt?: string;
  /** Required when rejecting. */
  decisionNote?: string;
  paidBy?: string;
  paidAt?: string;
  paymentMode?: 'CASH' | 'UPI' | 'BANK_TRANSFER';
  paymentReference?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}
