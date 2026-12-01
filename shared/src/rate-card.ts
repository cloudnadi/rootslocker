import type { ShippingServiceType } from './site';
import type { RateDataset } from './shipping-rates';

/**
 * The structured rate card (src/data/rate-card.json): one row per carrier, service, destination and
 * weight step, each with its own `source` and `checked_on`. This is the only place carrier prices
 * are kept; the calculator reads it through `datasetsFromRateCard`.
 */
export interface RateCardService {
  carrier: string;
  carrier_name: string;
  /** Customer-facing name for the whole offer (e.g. "RootsLocker Economy"). When set it replaces "carrier · service" on the website. */
  display_name?: string;
  service: string;
  service_type: ShippingServiceType;
  kind: 'VERIFIED_RATE' | 'PUBLIC_BENCHMARK';
  currency: 'INR';
  basis: string;
  source: { title: string; url: string; published_year: number };
  /** The date the rate starts to apply (YYYY-MM-DD). */
  valid_from?: string;
  /** Verified rates only: the last day the rate may be used (YYYY-MM-DD). */
  valid_until?: string;
  validation: { status: 'UNVALIDATED' | 'VALIDATED'; by?: string; on?: string; notes?: string };
  unvalidated_visible_in: string[];
  volumetric: { divisor: number; round_up_to_kg: number; verified: boolean };
  /** The carrier's published fuel surcharge, as shown to customers. Null until confirmed. */
  /** True when the carrier's rates already include the fuel surcharge (so no separate line is shown). */
  fuel_included?: boolean;
  fuel_surcharge: { pct: number; as_of: string; source: string } | null;
  /** Carrier zone per destination (informational). */
  zones?: Record<string, string>;
  excludes: string[];
  /** Planning transit window shown to customers for this service. Falls back to the site-wide default when absent. */
  transit?: { min: number; max: number; unit: 'weeks' | 'businessDays'; may_be_longer: boolean };
}

export interface RateCardRow {
  carrier: string;
  service: string;
  /** ISO country code. */
  destination: string;
  weight_kg: number;
  /** INR paise. */
  amount_inr_paise: number;
  source: string;
  /** YYYY-MM-DD */
  checked_on: string;
}

export interface RateCardFile {
  schema_version: number;
  _about?: string;
  services: RateCardService[];
  rates: RateCardRow[];
}

export const rateCardServiceId = (s: { carrier: string; service: string }) => `${s.carrier}/${s.service}`;

/** Turns the rate card into the datasets the estimate engine uses. */
export function datasetsFromRateCard(file: RateCardFile): RateDataset[] {
  return file.services.map((s) => {
    const rows = file.rates.filter((r) => r.carrier === s.carrier && r.service === s.service);
    const rates: RateDataset['rates'] = {};
    for (const r of rows) {
      const lane = (rates[r.destination] ??= { zone: s.zones?.[r.destination], byWeightKg: {} });
      lane.byWeightKg[r.weight_kg] = r.amount_inr_paise;
    }
    const checked = rows.map((r) => r.checked_on).sort().pop() ?? '';
    return {
      id: `${s.carrier}-${s.service}`.toLowerCase().replace(/[^a-z0-9]+/g, '-') + (s.kind === 'PUBLIC_BENCHMARK' ? '-public' : ''),
      kind: s.kind,
      carrierCode: s.carrier,
      carrierName: s.carrier_name,
      displayName: s.display_name,
      serviceName: s.service,
      serviceType: s.service_type,
      currency: s.currency,
      basis: s.basis,
      source: { title: s.source.title, url: s.source.url, publishedYear: s.source.published_year },
      lastUpdated: checked,
      validFrom: s.valid_from,
      validUntil: s.valid_until,
      validation: s.validation,
      unvalidatedVisibleIn: s.unvalidated_visible_in,
      volumetric: { divisor: s.volumetric.divisor, roundUpToKg: s.volumetric.round_up_to_kg, verified: s.volumetric.verified },
      fuelIncluded: s.fuel_included,
      fuelSurcharge: s.fuel_surcharge && s.fuel_surcharge.pct > 0 ? { pct: s.fuel_surcharge.pct, asOf: s.fuel_surcharge.as_of, source: s.fuel_surcharge.source } : undefined,
      rates,
      excludes: s.excludes,
      transit: s.transit ? { min: s.transit.min, max: s.transit.max, unit: s.transit.unit, mayBeLonger: s.transit.may_be_longer } : undefined,
    } satisfies RateDataset;
  });
}

// ---------------------------------------------------------------------------
// Validation (used by `npm run rates:validate` and the unit tests)
// ---------------------------------------------------------------------------

export interface RateCardIssue {
  /** "carrier/service/destination" or "file" */
  where: string;
  code: 'GAP' | 'OFF_GRID' | 'DUPLICATE' | 'NOT_INCREASING' | 'BAD_AMOUNT' | 'MISSING_SOURCE' | 'BAD_DATE' | 'UNKNOWN_SERVICE' | 'NO_ROWS' | 'COVERAGE';
  message: string;
}

export interface RateCardValidationOptions {
  /** Step size every weight must sit on (kg). Default 0.5. */
  stepKg?: number;
  /** Launch coverage: every one of these destinations needs each service to run from `fromKg` to `toKg`. */
  require?: { destinations: string[]; fromKg: number; toKg: number; /** Every one of these service types must have at least one service in the card. */ serviceTypes?: ShippingServiceType[] };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const fmt = (kg: number) => `${kg} kg`;

/** Lists the weights in (lo, hi) that sit on the grid but have no row, e.g. 2 → 5 gives 2.5, 3, … 4.5. */
export function missingWeights(have: number[], stepKg: number): number[] {
  if (have.length < 2) return [];
  const idx = new Set(have.map((w) => Math.round(w / stepKg)));
  const sorted = [...idx].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = sorted[0]!; i <= sorted[sorted.length - 1]!; i++) if (!idx.has(i)) out.push(Math.round(i * stepKg * 1000) / 1000);
  return out;
}

export function validateRateCard(file: RateCardFile, opts: RateCardValidationOptions = {}): RateCardIssue[] {
  const defaultStep = opts.stepKg ?? 0.5;
  // A service billed in whole kilos (India Post parcels) is checked on a 1 kg grid; the rest on the default 0.5 kg grid.
  const stepOf = (r: { carrier: string; service: string }) => file.services.find((s) => rateCardServiceId(s) === rateCardServiceId(r))?.volumetric.round_up_to_kg ?? defaultStep;
  const issues: RateCardIssue[] = [];
  const known = new Set(file.services.map(rateCardServiceId));
  const groups = new Map<string, RateCardRow[]>();

  for (const r of file.rates) {
    const id = rateCardServiceId(r);
    const where = `${id}/${r.destination}`;
    if (!known.has(id)) issues.push({ where, code: 'UNKNOWN_SERVICE', message: `Row for ${fmt(r.weight_kg)} names a carrier/service that is not listed under "services".` });
    if (!r.source?.trim()) issues.push({ where, code: 'MISSING_SOURCE', message: `${fmt(r.weight_kg)} has no "source".` });
    if (!ISO_DATE.test(r.checked_on ?? '') || Number.isNaN(Date.parse(r.checked_on))) issues.push({ where, code: 'BAD_DATE', message: `${fmt(r.weight_kg)} has no valid "checked_on" (YYYY-MM-DD).` });
    if (!Number.isInteger(r.amount_inr_paise) || r.amount_inr_paise <= 0) issues.push({ where, code: 'BAD_AMOUNT', message: `${fmt(r.weight_kg)} has an invalid amount (${r.amount_inr_paise}); it must be a positive whole number of paise.` });
    const step = stepOf(r);
    if (!(r.weight_kg > 0) || Math.abs(r.weight_kg / step - Math.round(r.weight_kg / step)) > 1e-9) issues.push({ where, code: 'OFF_GRID', message: `${r.weight_kg} kg is not a multiple of ${step} kg.` });
    (groups.get(where) ?? groups.set(where, []).get(where)!).push(r);
  }

  for (const [where, rows] of groups) {
    const seen = new Set<number>();
    for (const r of rows) {
      if (seen.has(r.weight_kg)) issues.push({ where, code: 'DUPLICATE', message: `${fmt(r.weight_kg)} appears more than once.` });
      seen.add(r.weight_kg);
    }
    const step = stepOf(rows[0]!);
    const sorted = [...rows].sort((a, b) => a.weight_kg - b.weight_kg);
    const gap = missingWeights(sorted.map((r) => r.weight_kg), step);
    if (gap.length) {
      issues.push({ where, code: 'GAP', message: `no rate between ${fmt(sorted[0]!.weight_kg)} and ${fmt(sorted[sorted.length - 1]!.weight_kg)} for: ${gap.map((g) => `${g}`).join(', ')} kg` });
    }
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.amount_inr_paise < sorted[i - 1]!.amount_inr_paise) {
        issues.push({ where, code: 'NOT_INCREASING', message: `${fmt(sorted[i]!.weight_kg)} costs less than ${fmt(sorted[i - 1]!.weight_kg)}; a heavier parcel cannot be cheaper.` });
      }
    }
  }

  for (const s of file.services) {
    const id = rateCardServiceId(s);
    const step = stepOf(s);
    if (![...groups.keys()].some((k) => k.startsWith(`${id}/`))) issues.push({ where: id, code: 'NO_ROWS', message: 'service is listed but has no rates.' });
    for (const dest of opts.require?.destinations ?? []) {
      const rows = groups.get(`${id}/${dest}`) ?? [];
      const have = new Set(rows.map((r) => Math.round(r.weight_kg / step)));
      const need: number[] = [];
      for (let i = Math.round(opts.require!.fromKg / step); i <= Math.round(opts.require!.toKg / step); i++) if (!have.has(i)) need.push(Math.round(i * step * 1000) / 1000);
      if (need.length) {
        issues.push({
          where: `${id}/${dest}`,
          code: 'COVERAGE',
          message: rows.length
            ? `needs every ${step} kg step from ${fmt(opts.require!.fromKg)} to ${fmt(opts.require!.toKg)}; ${need.length} missing (first: ${need.slice(0, 6).join(', ')}${need.length > 6 ? ', …' : ''} kg).`
            : `no rates at all; needs every ${step} kg step from ${fmt(opts.require!.fromKg)} to ${fmt(opts.require!.toKg)}.`,
        });
      }
    }
  }
  for (const type of opts.require?.serviceTypes ?? []) {
    if (!file.services.some((s) => s.service_type === type)) issues.push({ where: type, code: 'COVERAGE', message: `no ${type} service in the rate card; customers will be asked for a quote for every ${type.toLowerCase()} shipment.` });
  }
  if (!file.rates.length) issues.push({ where: 'file', code: 'NO_ROWS', message: 'the rate card has no rows.' });
  return issues;
}

// ---------------------------------------------------------------------------
// CSV import (used by scripts/import-rate-card.ts)
// ---------------------------------------------------------------------------

/**
 * Parses a rate-card CSV with the columns `destination,weight_kg,amount_inr` (amount in rupees, as
 * printed in the carrier's tariff) into rows (paise). Throws with the line number on any bad row.
 */
/** Splits one CSV line, honouring "double quoted, cells" so amounts like "1,250.50" survive. */
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

export function parseRateCsv(text: string, meta: { carrier: string; service: string; source: string; checkedOn: string }): RateCardRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const header = splitCsvLine(lines.shift() ?? '').map((h) => h.toLowerCase());
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`The CSV needs a "${name}" column (found: ${header.join(', ') || 'nothing'}).`);
    return i;
  };
  const [iDest, iKg, iAmt] = [col('destination'), col('weight_kg'), col('amount_inr')];
  return lines.map((line, n) => {
    const cells = splitCsvLine(line);
    const kg = Number(cells[iKg]);
    const rupees = Number((cells[iAmt] ?? '').replace(/[₹\s]/g, '').replace(/,/g, ''));
    const destination = (cells[iDest] ?? '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(destination)) throw new Error(`Line ${n + 2}: destination "${cells[iDest]}" is not a 2-letter country code.`);
    if (!(kg > 0)) throw new Error(`Line ${n + 2}: weight_kg "${cells[iKg]}" is not a positive number.`);
    if (!(rupees > 0)) throw new Error(`Line ${n + 2}: amount_inr "${cells[iAmt]}" is not a positive amount.`);
    return { carrier: meta.carrier, service: meta.service, destination, weight_kg: kg, amount_inr_paise: Math.round(rupees * 100), source: meta.source, checked_on: meta.checkedOn };
  });
}

/** Adds rows to the card, replacing any existing row for the same carrier, service, destination and weight. */
export function mergeRateRows(file: RateCardFile, rows: RateCardRow[], opts: { replaceService?: boolean } = {}): RateCardFile {
  const key = (r: RateCardRow) => `${r.carrier}/${r.service}/${r.destination}/${r.weight_kg}`;
  const incoming = new Map(rows.map((r) => [key(r), r]));
  const services = new Set(rows.map((r) => `${r.carrier}/${r.service}`));
  const kept = file.rates.filter((r) => !incoming.has(key(r)) && !(opts.replaceService && services.has(`${r.carrier}/${r.service}`)));
  const sorted = [...kept, ...incoming.values()].sort((a, b) => a.carrier.localeCompare(b.carrier) || a.service.localeCompare(b.service) || a.destination.localeCompare(b.destination) || a.weight_kg - b.weight_kg);
  return { ...file, rates: sorted };
}
