/** The password rules enforced by the sign-in service (Cognito policy: 12+ characters, upper, lower, number, symbol). */
export const PASSWORD_RULES = ['length', 'upper', 'lower', 'number', 'symbol'] as const;
export type PasswordRule = (typeof PASSWORD_RULES)[number];

export const MIN_PASSWORD_LENGTH = 12;

export function passwordChecks(password: string): Record<PasswordRule, boolean> {
  return {
    length: password.length >= MIN_PASSWORD_LENGTH,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
    symbol: /[^A-Za-z0-9\s]/.test(password),
  };
}

export const passwordMeetsPolicy = (password: string) => Object.values(passwordChecks(password)).every(Boolean);

/** 'empty' until something is typed; 'weak' while a rule is unmet; 'good' once the policy is met; 'strong' for 16+ characters on top. */
export function passwordStrength(password: string): 'empty' | 'weak' | 'good' | 'strong' {
  if (!password) return 'empty';
  if (!passwordMeetsPolicy(password)) return 'weak';
  return password.length >= 16 ? 'strong' : 'good';
}
