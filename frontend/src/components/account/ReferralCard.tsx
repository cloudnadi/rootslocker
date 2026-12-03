'use client';

import { useState } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { inr } from '@/lib/format';

type Referrals =
  | { enabled: false }
  | {
      enabled: true; code: string; linkPath: string; friendDiscountInr: number; rewardInr: number; minQualifyingInr: number;
      invited: number; rewarded: number; waiting: number; referredBy?: { code: string; status: string }; canEnterCode: boolean;
    };

/** Account → Rewards: the customer's referral code and link to share, and a box to enter a friend's code. */
export function ReferralCard() {
  const { data, reload } = useApi<Referrals>('/me/referrals');
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (!data?.enabled) return null;
  const link = `${typeof window === 'undefined' ? '' : window.location.origin}${data.linkPath}`;
  const vars = { friend: inr(data.friendDiscountInr), reward: inr(data.rewardInr), min: inr(data.minQualifyingInr) };

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function apply(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      await api('/me/referrals', { body: { code } });
      setMsg({ tone: 'success', text: t('referral.applied') });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : t('common.errorGeneric') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">{t('referral.inviteTitle')}</h2>
      <p className="mt-1 text-sm text-charcoal-700">{t('referral.inviteText', vars)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3" data-testid="referral-code">
        <span className="text-sm text-charcoal-600">{t('referral.yourCode')}</span>
        <code className="rounded-lg bg-mist-100 px-3 py-1.5 text-lg font-bold tracking-wide">{data.code}</code>
        <Button type="button" variant="secondary" onClick={() => void copy()}>{copied ? t('referral.copied') : t('referral.copyLink')}</Button>
        <a className="text-sm font-semibold underline" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(t('referral.shareText', { code: data.code, friend: vars.friend, link }))}`}>{t('referral.share')}</a>
      </div>
      <p className="mt-3 text-xs text-charcoal-600" data-testid="referral-stats">{t('referral.stats', { invited: String(data.invited), rewarded: String(data.rewarded), waiting: String(data.waiting) })}</p>
      {data.referredBy && <p className="mt-2 text-xs text-charcoal-600">{t('referral.referredBy', { code: data.referredBy.code })}</p>}
      {data.canEnterCode && (
        <form onSubmit={apply} className="mt-5 border-t border-line pt-4" data-testid="referral-enter">
          <h3 className="text-sm font-semibold">{t('referral.enterTitle')}</h3>
          <p className="text-xs text-charcoal-600">{t('referral.enterHint')}</p>
          <div className="mt-2 flex items-end gap-2">
            <div className="flex-1"><Input label={t('referral.enterLabel')} value={code} maxLength={20} required autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} /></div>
            <Button type="submit" variant="secondary" loading={busy}>{t('referral.enterButton')}</Button>
          </div>
        </form>
      )}
      {msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
    </Card>
  );
}
