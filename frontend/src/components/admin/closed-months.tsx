'use client';

import { useMemo } from 'react';
import { Alert, Badge } from '@/components/ui';
import { useAdminApi } from './common';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-11" or "2026-11-05" → "November 2026". */
export const monthLabel = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`;

/**
 * Which months are closed at month-end, as a check on a date (YYYY-MM-DD) or month (YYYY-MM).
 * The server refuses changes to a closed month either way; this lets the ledger pages say so up front.
 */
export function useClosedMonths() {
  const { data } = useAdminApi<{ months: string[] }>('/admin/books/closed-months');
  return useMemo(() => {
    const closed = new Set(data?.months ?? []);
    return (date: string) => !!date && closed.has(date.slice(0, 7));
  }, [data]);
}

/** Shown on a ledger row in place of its Remove, Void or Approve action. */
export function MonthClosedBadge() {
  return <span title="This month is closed at month-end, so this entry is locked. A Super Admin can reopen the month."><Badge tone="neutral">Month closed</Badge></span>;
}

/** Shown on a ledger form when the chosen date falls in a closed month. */
export function ClosedMonthNotice({ date }: { date: string }) {
  return <Alert tone="warning" title={`${monthLabel(date)} is closed`}>Entries dated in a closed month cannot be added. Record it in the current month instead, or ask a Super Admin to reopen {monthLabel(date)}.</Alert>;
}
