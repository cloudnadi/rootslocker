import { describe, expect, it } from 'vitest';
import { DEFAULT_REWARDS_SETTINGS, allocateCredit, creditEarned, creditEligibleInr, creditUsable, proportionOf, rewardsSettings } from '../benefits/credit';

const s = DEFAULT_REWARDS_SETTINGS;

describe('RootsLocker Credit rules', () => {
  it('earns 1 credit per ₹20 of eligible charges paid, in whole rupees', () => {
    expect(creditEarned(59_500, s)).toBe(2_900);
    expect(creditEarned(1_999, s)).toBe(0);
    expect(creditEarned(120_000, { inrPerCredit: 10 })).toBe(12_000);
  });

  it('counts only eligible charges, net of the staff discount and the offer', () => {
    const lines = [
      { code: 'PRODUCT' as const, amount: 850_000 },
      { code: 'SERVICE_FEE' as const, amount: 60_000 },
      { code: 'INTERNATIONAL_SHIPPING' as const, amount: 300_000 },
    ];
    expect(creditEligibleInr(lines, s)).toBe(60_000);
    expect(creditEligibleInr(lines, s, 10_000)).toBe(50_000);
  });

  it('allows up to 20% of eligible charges, nothing below the ₹100 minimum balance', () => {
    expect(creditUsable(50_000, 59_500, s)).toBe(11_900);
    expect(creditUsable(5_000, 59_500, s)).toBe(0);
    expect(creditUsable(10_000, 1_000_000, s)).toBe(10_000);
  });

  it('spends the soonest-expiring credit first and refuses to overdraw', () => {
    const lots = [
      { lotId: 'late', remainingInr: 10_000, status: 'AVAILABLE' as const, expiresAt: '2027-12-01', createdAt: '2026-12-01' },
      { lotId: 'early', remainingInr: 5_000, status: 'AVAILABLE' as const, expiresAt: '2027-01-01', createdAt: '2026-12-02' },
      { lotId: 'gone', remainingInr: 9_000, status: 'EXPIRED' as const, expiresAt: '2026-01-01', createdAt: '2025-01-01' },
    ];
    expect(allocateCredit(lots, 8_000)).toEqual([{ lotId: 'early', amountInr: 5_000 }, { lotId: 'late', amountInr: 3_000 }]);
    expect(() => allocateCredit(lots, 20_000)).toThrow('Not enough credit');
  });

  it('splits a partial return across lots in whole rupees, never more than each took', () => {
    const parts = proportionOf([{ lotId: 'a', amountInr: 10_000 }, { lotId: 'b', amountInr: 1_900 }], 5_900);
    expect(parts.reduce((t, p) => t + p.amountInr, 0)).toBe(5_900);
    expect(parts[0]).toEqual({ lotId: 'a', amountInr: 4_900 });
  });

  it('fills settings saved before a field existed with its default', () => {
    expect(rewardsSettings({ rewards: { enabled: true } as never })).toMatchObject({ enabled: true, expiryDays: 365, maxRedeemPct: 20 });
    expect(rewardsSettings({})).toEqual(DEFAULT_REWARDS_SETTINGS);
  });
});
