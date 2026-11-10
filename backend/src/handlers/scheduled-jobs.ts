import { getDeps } from '../container';
import { logger } from '../lib/logger';
import { updateExchangeRates } from '../services/exchange-rates';
import { retryPendingInvoices } from '../services/invoices';
import { alertMissingPhotos, sendStorageReminders } from '../services/jobs';

/** Invoked daily by an EventBridge schedule (09:00 IST). Each job runs even if another fails. */
export const handler = async () => {
  const deps = getDeps();
  const results: Record<string, unknown> = {};
  try {
    results.storageReminders = await sendStorageReminders(deps);
    logger.info('storage reminders sent', results.storageReminders as Record<string, unknown>);
  } catch (err) {
    logger.error('storage reminders failed', { err });
    results.storageReminders = { error: true };
  }
  try {
    results.missingPhotos = await alertMissingPhotos(deps);
    logger.info('missing-photo alert', results.missingPhotos as Record<string, unknown>);
  } catch (err) {
    logger.error('missing-photo alert failed', { err });
    results.missingPhotos = { error: true };
  }
  try {
    const inv = await retryPendingInvoices(deps);
    results.invoices = { pending: inv.pending.length, issued: inv.issued.length, failed: inv.failed.length, alerted: inv.alerted };
    logger.info('invoice retry', results.invoices as Record<string, unknown>);
  } catch (err) {
    logger.error('invoice retry failed', { err });
    results.invoices = { error: true };
  }
  try {
    const fx = await updateExchangeRates(deps, deps.fx);
    results.exchangeRates = fx;
    logger.info('exchange-rate update', { status: fx.status, asOf: fx.asOf, applied: Object.keys(fx.applied), held: Object.keys(fx.held), missing: fx.missing });
  } catch (err) {
    logger.error('exchange-rate update failed', { err });
    results.exchangeRates = { error: true };
  }
  return results;
};
