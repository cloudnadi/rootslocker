/** Largest quantity the "Can I ship this?" checker accepts (the API enforces the same limit). */
export const MAX_QUANTITY = 10_000;

export type QuantityCheck = { ok: true; value?: number } | { ok: false; reason: 'invalid' | 'tooMany' };

/**
 * The quantity field is optional: blank means "not given". Anything typed has to be a whole number from 1 to 10,000.
 * `badInput` is the browser's own verdict for text a number field cannot represent (for example "1e").
 */
export function checkQuantity(raw: string, badInput = false): QuantityCheck {
  if (badInput) return { ok: false, reason: 'invalid' };
  const text = raw.trim();
  if (text === '') return { ok: true };
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) return { ok: false, reason: 'invalid' };
  if (n > MAX_QUANTITY) return { ok: false, reason: 'tooMany' };
  return { ok: true, value: n };
}
