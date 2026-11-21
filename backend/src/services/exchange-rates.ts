import { DISPLAY_CURRENCIES, SWITCHER_CURRENCIES, type CurrencyCode, type PlatformConfig } from '@rootslocker/shared';
import type { FxProvider } from '../integrations/fx';
import { logger } from '../lib/logger';
import { audit } from './audit';
import type { Actor, Deps } from './context';

export interface FxUpdateResult {
  status: 'UPDATED' | 'UNCHANGED' | 'DISABLED' | 'FAILED';
  asOf?: string;
  applied: Record<string, { from?: number; to: number }>;
  /** Moved more than the allowed daily change: not applied, team alerted. */
  held: Record<string, { current: number; proposed: number; changePct: number }>;
  missing: string[];
  error?: string;
}

const SYSTEM_FX: Actor = { type: 'SYSTEM', id: 'system:exchange-rates' };

/** Rates are stored with 6 significant digits (JPY ≈ 0.561234, USD ≈ 84.1234). */
const round6 = (n: number) => Number(n.toPrecision(6));

/**
 * Fetches market rates, applies the configured margin and saves them (versioned + audited).
 * Runs daily from the scheduled-jobs Lambda; also callable from Admin → Configuration ("Update
 * now"), which works even when the daily update is switched off.
 */
export async function updateExchangeRates(deps: Deps, provider: FxProvider, opts: { actor?: Actor; manual?: boolean } = {}): Promise<FxUpdateResult> {
  const actor = opts.actor ?? SYSTEM_FX;
  const current = await deps.repos.config.get();
  const empty = { applied: {}, held: {}, missing: [] };
  if (!current.fxAutoUpdate.enabled && !opts.manual) return { status: 'DISABLED', ...empty };

  // The supported list, plus the currencies the shipping calculator shows beside INR (JPY, USD, GBP, CAD, AUD, AED),
  // so a destination's rate is never missing just because it is not a customer-selectable currency.
  const currencies = [...new Set<CurrencyCode>([...current.supportedCurrencies, ...DISPLAY_CURRENCIES, ...SWITCHER_CURRENCIES])].filter((c) => c !== 'INR');
  let quote;
  try {
    quote = await provider.fetch(currencies);
  } catch (err) {
    logger.error('exchange-rate fetch failed', { err });
    return { status: 'FAILED', ...empty, error: err instanceof Error ? err.message : String(err) };
  }

  const { marginPct, maxDailyChangePct } = current.fxAutoUpdate;
  const result: FxUpdateResult = { status: 'UNCHANGED', asOf: quote.asOf, applied: {}, held: {}, missing: [] };
  const nextRates: PlatformConfig['exchangeRates'] = { ...current.exchangeRates };
  for (const code of currencies) {
    const market = quote.inrPerUnit[code];
    if (!market) {
      result.missing.push(code);
      continue;
    }
    const proposed = round6(market * (1 - marginPct / 100));
    const existing = current.exchangeRates[code];
    if (existing !== undefined) {
      const changePct = Math.abs(proposed - existing) / existing * 100;
      if (changePct > maxDailyChangePct) {
        result.held[code] = { current: existing, proposed, changePct: Math.round(changePct * 10) / 10 };
        continue;
      }
      if (existing === proposed) continue;
    }
    nextRates[code as CurrencyCode] = proposed;
    result.applied[code] = { from: existing, to: proposed };
  }

  if (Object.keys(result.applied).length) {
    const now = deps.clock.now().toISOString();
    const next: PlatformConfig = {
      ...current,
      exchangeRates: nextRates,
      exchangeRatesUpdatedAt: now,
      exchangeRatesSource: `${quote.source}, ${quote.asOf}, margin ${marginPct}%`,
      version: current.version + 1,
      updatedAt: now,
      updatedBy: actor.id,
    };
    await deps.repos.config.save(next, current.version);
    await audit(deps, actor, 'config.exchange_rates_updated', { type: 'CONFIG', id: 'CURRENT' }, { exchangeRates: current.exchangeRates }, { exchangeRates: nextRates });
    result.status = 'UPDATED';
  }

  if (Object.keys(result.held).length) {
    await audit(deps, actor, 'config.exchange_rates_held', { type: 'CONFIG', id: 'CURRENT' }, undefined, result.held);
    const lines = Object.entries(result.held).map(([c, h]) => `${c}: current ${h.current}, new ${h.proposed} (${h.changePct}% change)`);
    for (const to of current.enquiryAlertEmails) {
      try {
        await deps.email.send({
          to,
          subject: '[RootsLocker] Exchange-rate update held for review',
          text: [
            `These rates moved more than the allowed ${maxDailyChangePct}% in one update, so they were NOT applied:`,
            '',
            ...lines,
            '',
            `Source: ${quote.source}, ${quote.asOf} (margin ${marginPct}%).`,
            'If the move is genuine, enter the new rate in Admin → Configuration → Exchange rates, or raise the allowed daily change.',
          ].join('\n'),
        });
      } catch (err) {
        logger.warn('exchange-rate alert e-mail failed', { err });
      }
    }
  }
  return result;
}
