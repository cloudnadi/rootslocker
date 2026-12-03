'use client';

import type { CreditLot, RewardLedgerEntry } from '@rootslocker/shared';
import { Alert, Card, EmptyState, ErrorState, Loading, PageHeader } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { ReferralCard } from '@/components/account/ReferralCard';
import { date, inr } from '@/lib/format';

interface Rewards {
  enabled: boolean;
  availableInr: number;
  pendingInr: number;
  reservedInr: number;
  expiringSoon?: { amountInr: number; firstDate: string };
  lots: CreditLot[];
  history: RewardLedgerEntry[];
  rules: { inrPerCredit: number; minRedeemInr: number; maxRedeemPct: number; expiryDays: number };
}

/** Movements that add credit show with a plus, those that take it away with a minus. */
const ADDS = new Set(['EARNED', 'RELEASED', 'RETURNED', 'MANUAL_ADJUSTMENT']);

/** Account → Rewards: RootsLocker Credit available, pending and expiring, the credit held, and its history. */
export default function RewardsPage() {
  const { data, error, loading, reload } = useApi<Rewards>('/me/rewards');
  if (!data && loading) return <Loading />;
  if (!data) return <ErrorState error={error} onRetry={reload} />;
  const r = data.rules;
  return (
    <div className="space-y-6">
      <PageHeader title={t('credit.title')} intro={t('credit.intro')} />
      {!data.enabled && <Alert tone="info">{t('credit.off')}</Alert>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-charcoal-600">{t('credit.available')}</p>
          <p className="mt-1 text-3xl font-bold" data-testid="credit-available">{inr(data.availableInr)}</p>
        </Card>
        <Card>
          <p className="text-sm text-charcoal-600">{t('credit.pending')}</p>
          <p className="mt-1 text-2xl font-bold" data-testid="credit-pending">{inr(data.pendingInr)}</p>
          <p className="mt-1 text-xs text-charcoal-600">{t('credit.pendingHint')}</p>
        </Card>
        {data.reservedInr > 0 && (
          <Card>
            <p className="text-sm text-charcoal-600">{t('credit.reserved')}</p>
            <p className="mt-1 text-2xl font-bold">{inr(data.reservedInr)}</p>
          </Card>
        )}
      </div>
      <ReferralCard />
      {data.expiringSoon && <Alert tone="warning">{t('credit.expiring', { amount: inr(data.expiringSoon.amountInr), date: date(data.expiringSoon.firstDate) })}</Alert>}

      {data.lots.length > 0 && (
        <Card>
          <h2 className="font-bold">{t('credit.lotsTitle')}</h2>
          <ul className="mt-3 divide-y divide-line text-sm">
            {data.lots.map((l) => (
              <li key={l.lotId} className="flex justify-between gap-3 py-2">
                <span>{l.description}{l.expiresAt && <span className="text-charcoal-600"> · {t('credit.lotExpires', { date: date(l.expiresAt) })}</span>}</span>
                <span className="font-semibold">{inr(l.remainingInr)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <h2 className="font-bold">{t('credit.historyTitle')}</h2>
        {data.history.length === 0 ? (
          <EmptyState title={t('credit.empty')} />
        ) : (
          <ul className="mt-3 divide-y divide-line text-sm" data-testid="credit-history">
            {data.history.map((e) => (
              <li key={e.id} className="flex justify-between gap-3 py-2">
                <span>
                  <span className="font-semibold">{t(`credit.types.${e.type}`)}</span> · {e.description}
                  <span className="block text-xs text-charcoal-600">{date(e.createdAt)}</span>
                </span>
                <span className={ADDS.has(e.type) ? 'font-semibold text-green-700' : e.type === 'EARNED_PENDING' ? 'text-charcoal-600' : 'font-semibold'}>
                  {ADDS.has(e.type) || e.type === 'EARNED_PENDING' ? '+' : '−'}{inr(e.amountInr)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-charcoal-600">{t('credit.rules', { per: String(r.inrPerCredit), pct: String(r.maxRedeemPct), min: inr(r.minRedeemInr), months: String(Math.round(r.expiryDays / 30.4)) })}</p>
    </div>
  );
}
