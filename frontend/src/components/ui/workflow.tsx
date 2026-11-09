'use client';

import { PENDING_WARNING_KEY, eligibilityState, restrictionReasonKeys } from '@rootslocker/shared';
import type { ReactNode } from 'react';
import { t } from '@/i18n';
import { date } from '@/lib/format';
import { Alert, Badge, StatusBadge, cx } from './index';

/**
 * "Status + Timeline + Next Action" — the customer always knows where the item is,
 * what they need to do and what happens next.
 */
export function NextActionPanel({ entity, status, nextKey, mustAct, itemCount, children }: { entity: string; status: string; nextKey: string; mustAct: boolean; itemCount?: number; children?: ReactNode }) {
  return (
    <div className={cx('rounded-2xl border p-5', mustAct ? 'border-accent-400 bg-accent-50' : 'border-charcoal-900/10 bg-mist-100')}>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge entity={entity} status={status} itemCount={itemCount} />
        {mustAct ? (
          <span className="text-xs font-bold uppercase tracking-wider text-accent-800">{t('common.actionRequired')}</span>
        ) : (
          <span className="text-xs font-bold uppercase tracking-wider text-charcoal-600">{t('common.nextStep')}</span>
        )}
      </div>
      <p className="mt-3 text-sm text-charcoal-600">{t('common.whatNext')}</p>
      <p className="text-base font-semibold text-charcoal-900">{t(nextKey)}</p>
      {children && <div className="mt-4 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function MilestoneTimeline({ timeline }: { timeline: { milestone: string; reachedAt?: string; current: boolean }[] }) {
  return (
    <ol className="relative ml-3 border-l-2 border-charcoal-900/10">
      {timeline.map((m) => {
        const done = !!m.reachedAt;
        return (
          <li key={m.milestone} className="mb-5 ml-6 last:mb-0">
            <span
              className={cx(
                'absolute -left-[9px] mt-1 h-4 w-4 rounded-full border-2',
                m.current ? 'border-accent-600 bg-accent-400' : done ? 'border-charcoal-900 bg-navy-800' : 'border-charcoal-900/20 bg-white',
              )}
              aria-hidden="true"
            />
            <p className={cx('text-sm', done ? 'font-semibold text-charcoal-900' : 'text-charcoal-500')}>
              {t(`status.milestone.${m.milestone}`)}
              {m.current && <span className="sr-only"> (current)</span>}
            </p>
            {m.reachedAt && <p className="text-xs text-charcoal-600">{date(m.reachedAt, true)}</p>}
          </li>
        );
      })}
    </ol>
  );
}

export interface RestrictionInfo {
  flags: string[];
  blockingFlags: string[];
  warningKeys: string[];
  canProceed: boolean;
  eligibility?: string;
}

export const stateOf = (r: RestrictionInfo) => eligibilityState({ blockingFlags: r.blockingFlags as never, warningKeys: r.warningKeys, eligibility: r.eligibility as never });

/**
 * One badge for an item's eligibility, always readable as text (the icon and colour only repeat it):
 * grey "Eligibility check pending" (not checked yet, nothing for the customer to do), orange or red
 * "Shipping restriction" (staff recorded one), small green "Eligible" (confirmed).
 */
export function EligibilityBadge({ restrictions }: { restrictions?: RestrictionInfo }) {
  if (!restrictions) return null;
  const state = stateOf(restrictions);
  if (state === 'PENDING') {
    return (
      <span title={t('restriction.pendingHelp')}>
        <Badge tone="neutral"><span aria-hidden="true" className="mr-1">◔</span>{t('restriction.pending')}<span className="sr-only">. {t('restriction.pendingHelp')}</span></Badge>
      </span>
    );
  }
  if (state === 'RESTRICTED') {
    return <Badge tone={restrictions.canProceed ? 'accent' : 'red'}><span aria-hidden="true" className="mr-1">⚠</span>{t('restriction.badge')}</Badge>;
  }
  return <Badge tone="green"><span aria-hidden="true" className="mr-1">✓</span>{t('restriction.eligible')}</Badge>;
}

/** The recorded reasons as short text (for a card), or undefined when there is nothing recorded. */
export function restrictionReasonText(restrictions?: RestrictionInfo): string | undefined {
  if (!restrictions || stateOf(restrictions) !== 'RESTRICTED') return undefined;
  const reasons = restrictionReasonKeys({ blockingFlags: restrictions.blockingFlags as never, warningKeys: restrictions.warningKeys }).map((k) => t(k));
  return reasons.join(' · ') || undefined;
}

/**
 * The box under an item or product. Its heading says what is true: "Eligibility check pending" when nobody has
 * checked yet, "Shipping restrictions" (with the specific reasons) only when staff recorded one.
 */
export function RestrictionNotice({ restrictions }: { restrictions?: RestrictionInfo }) {
  if (!restrictions) return null;
  const state = stateOf(restrictions);
  if (state === 'ELIGIBLE') return null;
  if (state === 'PENDING') {
    return (
      <Alert tone="info" title={t('restriction.pending')}>
        {t('restriction.pendingHelp')}
      </Alert>
    );
  }
  return (
    <Alert tone={restrictions.canProceed ? 'warning' : 'error'} title={restrictions.canProceed ? t('shop.restrictions') : t('restriction.blocked')}>
      <ul className="list-disc space-y-1 pl-5">
        {restrictions.blockingFlags.map((f) => (
          <li key={f}>{t(`restriction.flags.${f}`)}</li>
        ))}
        {restrictions.warningKeys.filter((k) => k !== PENDING_WARNING_KEY).map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ul>
    </Alert>
  );
}
