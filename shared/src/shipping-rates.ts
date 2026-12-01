import rateCardJson from './data/rate-card.json';
import { datasetsFromRateCard, type RateCardFile } from './rate-card';
import type { ShippingServiceType } from './site';

/**
 * International shipping rate data used by the shipping calculator.
 *
 * Every dataset carries its own provenance and validation status, so the calculator can tell a
 * customer exactly what kind of number they are looking at:
 *
 *   VERIFIED_RATE     — a confirmed rate (e.g. a carrier contract rate) with a validity date.
 *   PUBLIC_BENCHMARK  — a published public tariff used as a reference only. Not a quote: it
 *                       excludes surcharges, taxes and remote-area fees.
 *
 * Unvalidated data is never used in production. To publish a dataset in production, someone
 * must check it against the source document and set `validation.status = 'VALIDATED'`
 * (with name and date) in a reviewed code change.
 */

export type RateDatasetKind = 'VERIFIED_RATE' | 'PUBLIC_BENCHMARK';

export interface RateDataset {
  id: string;
  kind: RateDatasetKind;
  carrierCode: string;
  carrierName: string;
  /** Customer-facing name of the offer; replaces "carrier · service" on the website when set. */
  displayName?: string;
  serviceName: string;
  serviceType: ShippingServiceType;
  currency: 'INR';
  /** What the amounts cover. */
  basis: string;
  source: { title: string; url: string; publishedYear: number };
  /** Date the figures were last checked against the source (ISO date). */
  lastUpdated: string;
  /** The date the rate starts to apply (ISO date). */
  validFrom?: string;
  /** Verified rates only: the date after which the rate must not be used. */
  validUntil?: string;
  validation: { status: 'UNVALIDATED' | 'VALIDATED'; by?: string; on?: string; notes?: string };
  /** Stages where UNVALIDATED data may still be shown (always labelled). Never includes production. */
  unvalidatedVisibleIn: string[];
  /** The rates already include the fuel surcharge: no separate line, and the result says so. */
  fuelIncluded?: boolean;
  /** The carrier's published fuel surcharge (shown as its own line). Absent until confirmed. */
  fuelSurcharge?: { pct: number; asOf: string; source: string };
  /** Carrier volumetric rule for this service. */
  volumetric: { divisor: number; roundUpToKg: number; verified: boolean };
  /** Rates per destination, keyed by exact chargeable weight in kg. No interpolation is ever done. */
  rates: Partial<Record<string, { zone?: string; byWeightKg: Record<number, number> }>>;
  excludes: string[];
  /** Planning transit window for this service; the site-wide default for its type applies when absent. */
  transit?: { min: number; max: number; unit: 'weeks' | 'businessDays'; mayBeLonger: boolean };
}

/**
 * All rate datasets known to the calculator, built from src/data/rate-card.json (the single source
 * of rate data). Economy holds only the few figures the owner supplied (see each row's `source`);
 * every other destination and weight shows "Quote required" until real rates are imported.
 */
export const RATE_DATASETS: RateDataset[] = datasetsFromRateCard(rateCardJson as unknown as RateCardFile);

/** DHL Express Worldwide, India 2026 public non-document tariff (reference data; see `validation`). */
export const DHL_EXPRESS_2026_BENCHMARK: RateDataset = RATE_DATASETS.find((d) => d.carrierCode === 'DHL' && d.serviceName === 'Express Worldwide')!;

/** Whether a dataset may be used in the given deployment stage. */
export function isDatasetUsable(d: RateDataset, stage: string, today = new Date()): boolean {
  if (d.kind === 'VERIFIED_RATE' && d.validUntil && new Date(`${d.validUntil}T23:59:59Z`) < today) return false;
  if (d.validation.status === 'VALIDATED') return true;
  return d.unvalidatedVisibleIn.includes(stage);
}
