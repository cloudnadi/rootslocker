'use client';

import { cx } from '@/components/ui';
import { t } from '@/i18n';
import { PASSWORD_RULES, passwordChecks, passwordStrength } from '@/lib/password';

/** A live checklist of the password rules, with a strength label. The summary is announced politely as the person types. */
export function PasswordChecklist({ password, id }: { password: string; id: string }) {
  const checks = passwordChecks(password);
  const met = PASSWORD_RULES.filter((r) => checks[r]).length;
  const strength = passwordStrength(password);
  return (
    <div id={id} data-testid="password-checklist" className="text-xs text-charcoal-700">
      <p className="mb-1 font-semibold" role="status" aria-live="polite">
        {t('auth.passwordRules.summary', { met, total: PASSWORD_RULES.length })}
        {strength !== 'empty' && <> · <span data-testid="password-strength">{t(`auth.passwordRules.strength.${strength}`)}</span></>}
      </p>
      <ul className="space-y-0.5">
        {PASSWORD_RULES.map((r) => (
          <li key={r} data-met={checks[r]} className={cx('flex items-center gap-2', checks[r] ? 'text-[#2D5F3F]' : 'text-charcoal-700')}>
            <span aria-hidden="true" className="w-3 text-center">{checks[r] ? '✓' : '○'}</span>
            <span>{t(`auth.passwordRules.${r}`)}<span className="sr-only">{checks[r] ? ` — ${t('auth.passwordRules.met')}` : ` — ${t('auth.passwordRules.unmet')}`}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
