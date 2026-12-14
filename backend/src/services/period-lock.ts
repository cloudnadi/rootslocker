import { conflict } from '../lib/errors';
import type { Deps } from './context';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-11" → "November 2026". */
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** The month (YYYY-MM) a date or month string falls in. */
export const monthOf = (date: string) => date.slice(0, 7);

export async function isMonthClosed(deps: Deps, month: string) {
  return (await deps.repos.monthCloses.get(monthOf(month)))?.status === 'CLOSED';
}

/**
 * Refuses a change to finance records dated in a closed month. `what` says what was attempted, for the message.
 * Used by every ledger (order costs, overheads, claims, payroll) before it changes anything the month's figures include.
 */
export async function assertMonthOpen(deps: Deps, date: string, what: string) {
  const month = monthOf(date);
  if (await isMonthClosed(deps, month)) {
    throw conflict(`${monthName(month)} is closed, so you cannot ${what}. Record it in the current month instead, or ask a Super Admin to reopen ${monthName(month)}.`);
  }
}
