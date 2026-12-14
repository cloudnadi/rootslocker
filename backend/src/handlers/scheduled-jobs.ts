import { getDeps } from '../container';
import { logger } from '../lib/logger';
import { updateExchangeRates } from '../services/exchange-rates';
import { retryPendingInvoices } from '../services/invoices';
import { alertMissingPhotos, sendStorageReminders } from '../services/jobs';
import { releaseExpiredOfferHolds } from '../services/offer-holds';
import { alertCreditIssued, expireCredit, reconcileCredit, runWelcomeOffers } from '../benefits';
import { catchUpEarnings } from '../services/rewards-hooks';
import { expireIdentityVerifications } from '../services/identity';

async function offerHolds(deps: ReturnType<typeof getDeps>, results: Record<string, unknown>) {
  try {
    results.offerHolds = await releaseExpiredOfferHolds(deps);
    logger.info('offer holds', results.offerHolds as Record<string, unknown>);
  } catch (err) {
    logger.error('offer holds failed', { err });
    results.offerHolds = { error: true };
  }
}

/**
 * Invoked daily by an EventBridge schedule (09:00 IST), and hourly with `{ "jobs": ["offerHolds"] }` so a discount
 * held by an unpaid order is released within an hour of its hold ending. Each job runs even if another fails.
 */
export const handler = async (event?: { jobs?: string[] }) => {
  const deps = getDeps();
  const results: Record<string, unknown> = {};
  if (event?.jobs?.length) {
    if (event.jobs.includes('offerHolds')) await offerHolds(deps, results);
    return results;
  }
  await offerHolds(deps, results);
  // RootsLocker Credit: expiry and reminders, earned credit that missed its completion, and the balance check. Then the
  // welcome-offer reminders for customers who have not ordered yet.
  for (const [name, job] of [['creditExpiry', expireCredit], ['creditCatchUp', catchUpEarnings], ['creditReconcile', reconcileCredit], ['creditAlert', alertCreditIssued], ['welcomeOffers', runWelcomeOffers]] as const) {
    try {
      results[name] = await job(deps);
      logger.info(name, results[name] as Record<string, unknown>);
    } catch (err) {
      logger.error(`${name} failed`, { err });
      results[name] = { error: true };
    }
  }
  try {
    results.storageReminders = await sendStorageReminders(deps);
    logger.info('storage reminders sent', results.storageReminders as Record<string, unknown>);
  } catch (err) {
    logger.error('storage reminders failed', { err });
    results.storageReminders = { error: true };
  }
  try {
    results.identityExpiry = await expireIdentityVerifications(deps);
    logger.info('identity expiry', results.identityExpiry as Record<string, unknown>);
  } catch (err) {
    logger.error('identity expiry failed', { err });
    results.identityExpiry = { error: true };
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
