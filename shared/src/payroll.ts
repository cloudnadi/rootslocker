/**
 * Payroll register: a record of what each staff member is paid, kept for the books. It is NOT a payroll
 * calculator: PF, ESI and TDS are worked out in your payroll tool or by your accountant, and the figures
 * are entered here. Visible only to Super Admin and Finance.
 */
export const PAYROLL_KINDS = ['SALARY', 'BONUS', 'ALLOWANCE'] as const;
export type PayrollKind = (typeof PAYROLL_KINDS)[number];
export const PAYROLL_KIND_LABELS: Record<PayrollKind, string> = { SALARY: 'Monthly salary', BONUS: 'Bonus', ALLOWANCE: 'Allowance (separate payment)' };

export interface PayrollAllowance {
  label: string;
  /** Paise. */
  amountInr: number;
}

export interface PayrollEntry {
  id: string;
  status: 'ACTIVE' | 'VOIDED';
  kind: PayrollKind;
  staffId: string;
  staffName: string;
  staffEmail: string;
  /** The month paid for (YYYY-MM). */
  period: string;
  /** Basic salary or the bonus or allowance amount (paise). */
  basicInr: number;
  /** House rent, travel, phone and other allowances paid with a monthly salary. */
  allowances: PayrollAllowance[];
  /** Taken off the gross pay: advances recovered, employee PF/ESI, tax withheld (paise). Informational. */
  deductionsInr: number;
  /** Employer-side PF/ESI and similar paid on top (paise): a cost to the business, not part of the staff member's pay. */
  employerContributionsInr: number;
  /** Basic plus allowances. */
  grossInr: number;
  /** Gross minus deductions: what the staff member receives. */
  netPayInr: number;
  /** What the pay costs the business: gross plus employer contributions. */
  costInr: number;
  paidOn: string;
  paymentMode: 'CASH' | 'UPI' | 'BANK_TRANSFER';
  paymentReference?: string;
  note?: string;
  recordedBy: string;
  recordedByEmail?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}
