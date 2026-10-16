import type { FeaturedDestination, ShippingServiceType } from './site';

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
  serviceName: string;
  serviceType: ShippingServiceType;
  currency: 'INR';
  /** What the amounts cover. */
  basis: string;
  source: { title: string; url: string; publishedYear: number };
  /** Date the figures were last checked against the source (ISO date). */
  lastUpdated: string;
  /** Verified rates only: the date after which the rate must not be used. */
  validUntil?: string;
  validation: { status: 'UNVALIDATED' | 'VALIDATED'; by?: string; on?: string; notes?: string };
  /** Stages where UNVALIDATED data may still be shown (always labelled). Never includes production. */
  unvalidatedVisibleIn: string[];
  /** Carrier volumetric rule for this service. */
  volumetric: { divisor: number; roundUpToKg: number; verified: boolean };
  /** Rates per destination, keyed by exact chargeable weight in kg. No interpolation is ever done. */
  rates: Partial<Record<FeaturedDestination, { zone?: string; byWeightKg: Record<number, number> }>>;
  excludes: string[];
}

/**
 * DHL Express Worldwide — India 2026 public non-document base tariff (INR, paise).
 * Reference data only: zones and weight rows must be independently validated against the
 * official guide before production use.
 */
export const DHL_EXPRESS_2026_BENCHMARK: RateDataset = {
  id: 'dhl-express-worldwide-in-2026-public',
  kind: 'PUBLIC_BENCHMARK',
  carrierCode: 'DHL',
  carrierName: 'DHL Express',
  serviceName: 'Express Worldwide',
  serviceType: 'EXPRESS',
  currency: 'INR',
  basis: 'Published base tariff, non-document, export from India',
  source: {
    title: 'DHL Express Service & Rate Guide India 2026',
    url: 'https://mydhl.express.dhl/content/dam/downloads/in/en/rate-guide/service_and_rate_guide_in_en_2026.pdf.coredownload.pdf',
    publishedYear: 2026,
  },
  lastUpdated: '2026-10-16',
  validation: { status: 'UNVALIDATED', notes: 'Zones and weight rows not yet checked against the official guide.' },
  unvalidatedVisibleIn: ['local', 'test', 'dev', 'staging'],
  volumetric: { divisor: 5000, roundUpToKg: 0.5, verified: false },
  rates: {
    JP: { zone: '5', byWeightKg: { 2: 997500, 5: 1582800, 10: 2264800 } },
    US: { zone: '8', byWeightKg: { 2: 886700, 5: 1421300, 10: 2160000 } },
    GB: { zone: '7', byWeightKg: { 2: 862300, 5: 1376000, 10: 2058000 } },
    CA: { zone: '8', byWeightKg: { 2: 886700, 5: 1421300, 10: 2160000 } },
    AU: { zone: '6', byWeightKg: { 2: 1011800, 5: 1625700, 10: 2294900 } },
    AE: { zone: '1', byWeightKg: { 2: 700200, 5: 1093400, 10: 1465400 } },
  },
  excludes: ['Fuel and other carrier surcharges', 'Remote-area and oversize fees', 'GST and other taxes', 'Destination duties and taxes'],
};

/**
 * All rate datasets known to the calculator. Economy has NO data on purpose: no economy price is
 * shown until real, eligible quotes are obtained — customers are asked to request a quote.
 */
export const RATE_DATASETS: RateDataset[] = [DHL_EXPRESS_2026_BENCHMARK];

/** Whether a dataset may be used in the given deployment stage. */
export function isDatasetUsable(d: RateDataset, stage: string, today = new Date()): boolean {
  if (d.kind === 'VERIFIED_RATE' && d.validUntil && new Date(`${d.validUntil}T23:59:59Z`) < today) return false;
  if (d.validation.status === 'VALIDATED') return true;
  return d.unvalidatedVisibleIn.includes(stage);
}
