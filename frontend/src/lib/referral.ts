/**
 * A referral code from a friend's link, remembered in this browser for the configured days (30 by default) until the
 * customer signs in and it is applied to their account. Browser storage can be unavailable; then nothing is kept.
 */
const KEY = 'rl.referral';

export function rememberReferral(code: string, days = 30) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ code, until: Date.now() + days * 86_400_000 }));
  } catch {
    /* storage unavailable: the friend can still type the code */
  }
}

export function rememberedReferral(): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { code?: string; until?: number } | null;
    if (!v?.code || !v.until || v.until < Date.now()) return undefined;
    return v.code;
  } catch {
    return undefined;
  }
}

export function forgetReferral() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to do */
  }
}
