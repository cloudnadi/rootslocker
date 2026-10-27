import en from './en';

export const LOCALES = ['en'] as const; // Future: 'ja', 'hi', 'ml'
export type Locale = (typeof LOCALES)[number];

const dictionaries: Record<Locale, unknown> = { en };

function lookup(dict: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), dict);
}

/** Translate a dotted key with {{placeholder}} interpolation; falls back to English, then the key. */
export function translate(locale: Locale, key: string, vars?: Record<string, string | number | undefined>): string {
  const value = lookup(dictionaries[locale], key) ?? lookup(en, key);
  if (typeof value !== 'string') return key;
  return vars ? value.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? '')) : value;
}

/** Returns a raw (non-string) dictionary node, e.g. arrays of steps. */
export function messages<T = unknown>(key: string, locale: Locale = 'en'): T {
  return (lookup(dictionaries[locale], key) ?? lookup(en, key)) as T;
}

export const t = (key: string, vars?: Record<string, string | number | undefined>) => translate('en', key, vars);
export { en };
