'use client';

import type { ReactNode } from 'react';
import { t } from '@/i18n';
import { date } from '@/lib/format';
import { Alert, StatusBadge, cx } from './index';

/**
 * "Status + Timeline + Next Action" — the customer always knows where the item is,
 * what they need to do and what happens next.
 */
export function NextActionPanel({ entity, status, nextKey, mustAct, itemCount, children }: { entity: string; status: string; nextKey: string; mustAct: boolean; itemCount?: number; children?: ReactNode }) {
  return (
    <div className={cx('rounded-2xl border p-5', mustAct ? 'border-accent-400 bg-accent-50' : 'border-charcoal-900/10 bg-mist-100')}>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge entity={entity} status={status} itemCount={itemCount} />
        {mustAct && <span className="text-xs font-bold uppercase tracking-wider text-accent-800">{t('common.actionRequired')}</span>}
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
}

export function RestrictionNotice({ restrictions }: { restrictions?: RestrictionInfo }) {
  if (!restrictions || (!restrictions.warningKeys.length && restrictions.canProceed)) return null;
  return (
    <Alert tone={restrictions.canProceed ? 'warning' : 'error'} title={restrictions.canProceed ? t('shop.restrictions') : t('restriction.blocked')}>
      <ul className="list-disc space-y-1 pl-5">
        {restrictions.blockingFlags.map((f) => (
          <li key={f}>{t(`restriction.flags.${f}`)}</li>
        ))}
        {restrictions.warningKeys.map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ul>
    </Alert>
  );
}
