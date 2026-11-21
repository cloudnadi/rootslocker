import { describe, expect, it } from 'vitest';
import { checkQuantity } from '../ship-check-quantity';

describe('checkQuantity (BUG-013)', () => {
  it('treats a blank field as "not given"', () => {
    expect(checkQuantity('')).toEqual({ ok: true });
    expect(checkQuantity('   ')).toEqual({ ok: true });
  });

  it.each(['1', '2', '30', '10000', ' 7 ', '1e2'])('accepts the whole number %s', (raw) => {
    const r = checkQuantity(raw);
    expect(r.ok).toBe(true);
    expect(r.ok && r.value).toBe(Number(raw.trim()));
  });

  it.each(['0', '-1', '1.5', '0.5', '-0', 'abc', '1,5'])('rejects %s as invalid', (raw) => {
    expect(checkQuantity(raw)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects more than 10,000 with its own reason', () => {
    expect(checkQuantity('10001')).toEqual({ ok: false, reason: 'tooMany' });
  });

  it('rejects text the browser could not read as a number (badInput), even though the field value reads as blank', () => {
    expect(checkQuantity('', true)).toEqual({ ok: false, reason: 'invalid' });
  });
});
