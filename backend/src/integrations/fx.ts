/**
 * Exchange-rate sources. Rates are returned as INR per 1 unit of each currency.
 */
export interface FxQuote {
  /** INR per 1 unit, market (mid) rate. */
  inrPerUnit: Record<string, number>;
  /** Date the source published the rates (YYYY-MM-DD). */
  asOf: string;
  source: string;
}

export interface FxProvider {
  fetch(currencies: string[]): Promise<FxQuote>;
}

/** The UAE dirham has been officially pegged at 3.6725 AED per US dollar since 1997. */
export const AED_PER_USD = 3.6725;

type Fetch = typeof fetch;

/**
 * European Central Bank daily reference rates via Frankfurter (free, no API key). The ECB does not
 * publish AED, so it is derived from the official USD peg.
 */
export class FrankfurterFxProvider implements FxProvider {
  constructor(
    private readonly baseUrl = process.env.FX_API_URL || 'https://api.frankfurter.dev/v1',
    private readonly http: Fetch = (...args) => fetch(...args),
  ) {}

  async fetch(currencies: string[]): Promise<FxQuote> {
    const wanted = new Set(currencies.filter((c) => c !== 'INR'));
    const symbols = new Set([...wanted].filter((c) => c !== 'AED'));
    if (wanted.has('AED')) symbols.add('USD');
    const res = await this.http(`${this.baseUrl}/latest?base=INR&symbols=${[...symbols].sort().join(',')}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Exchange-rate source returned HTTP ${res.status}`);
    const body = (await res.json()) as { base?: string; date?: string; rates?: Record<string, number> };
    if (body.base !== 'INR' || !body.rates || !body.date) throw new Error('Unexpected exchange-rate response');
    const inrPerUnit: Record<string, number> = {};
    for (const [code, unitsPerInr] of Object.entries(body.rates)) {
      if (typeof unitsPerInr === 'number' && unitsPerInr > 0) inrPerUnit[code] = 1 / unitsPerInr;
    }
    if (wanted.has('AED') && inrPerUnit.USD) inrPerUnit.AED = inrPerUnit.USD / AED_PER_USD;
    for (const code of Object.keys(inrPerUnit)) if (!wanted.has(code)) delete inrPerUnit[code];
    return { inrPerUnit, asOf: body.date, source: 'ECB reference rates (via Frankfurter)' };
  }
}
