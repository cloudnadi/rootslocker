/**
 * Month-end close: once a month's books are reported, the finance records dated in it are locked so the figures the
 * accountant has cannot change underneath them. A Super Admin can reopen a month, with a reason, and it is audited.
 */
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface MonthCloseSnapshot {
  incomeInr: number;
  orderCostsInr: number;
  grossMarginInr: number;
  unlinkedCostsInr: number;
  overheadsInr: number;
  staffClaimsInr: number;
  /** null for a viewer who may not see payroll. */
  payrollInr: number | null;
  totalCostsInr: number | null;
  netResultInr: number | null;
}

export interface MonthClose {
  /** The month, YYYY-MM. */
  id: string;
  /** CLOSED = locked. REOPENED = unlocked again for corrections; close it again when done. */
  status: 'CLOSED' | 'REOPENED';
  closedAt: string;
  closedBy: string;
  closedByEmail?: string;
  note?: string;
  /** The month's profit and loss as it stood when it was closed. */
  snapshot: MonthCloseSnapshot;
  /** Paid orders without recorded costs that the closer chose to close over (so the margin was knowingly incomplete). */
  acknowledgedUncostedOrders?: number;
  reopenedAt?: string;
  reopenedBy?: string;
  reopenReason?: string;
  /** How many times this month has been closed. */
  closeCount: number;
  createdAt: string;
  updatedAt: string;
  version: number;
}
