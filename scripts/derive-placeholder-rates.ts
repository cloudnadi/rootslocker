/**
 * Fills the gaps in a service's rate card with PLACEHOLDER prices so the calculator can show one
 * price for every 0.5 kg step while the carrier's real tariff is not on file.
 *
 *   npx tsx scripts/derive-placeholder-rates.ts --carrier DHL --service "Express Worldwide" --to 30 --checked-on 2026-11-09
 *
 * Method (per destination): keep the rows already in the file (the published anchor weights) exactly
 * as they are, interpolate straight lines between neighbouring anchors, and continue the last two
 * anchors' slope beyond the heaviest one (and the first two anchors' slope below the lightest).
 * Every derived price is rounded to whole rupees, and its `source` says it is derived. These are NOT
 * the carrier's prices: replace them with `npm run rates:import -- --replace` once you have the
 * tariff. The service stays UNVALIDATED, so production never shows them.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RateCardFile, RateCardRow } from '../shared/src/rate-card';

const args = process.argv.slice(2);
const value = (name: string, fallback?: string): string => {
  const i = args.indexOf(`--${name}`);
  const v = i >= 0 ? args[i + 1] : fallback;
  if (!v) throw new Error(`Missing --${name}`);
  return v;
};
const carrier = value('carrier');
const service = value('service');
const toKg = Number(value('to', '30'));
const checkedOn = value('checked-on');
const STEP = 0.5;

const path = resolve('shared/src/data/rate-card.json');
const card = JSON.parse(readFileSync(path, 'utf8')) as RateCardFile;
const mine = card.rates.filter((r) => r.carrier === carrier && r.service === service);
const others = card.rates.filter((r) => !(r.carrier === carrier && r.service === service));
const publishedSource = (r: RateCardRow) => r.source;

const out: RateCardRow[] = [];
for (const dest of [...new Set(mine.map((r) => r.destination))]) {
  // Anchors = rows that were not derived by an earlier run.
  const anchors = mine.filter((r) => r.destination === dest && !r.source.startsWith('DERIVED')).sort((a, b) => a.weight_kg - b.weight_kg);
  if (anchors.length < 2) throw new Error(`${dest}: need at least two published weights to derive from`);
  const priceAt = (kg: number): number => {
    const exact = anchors.find((a) => a.weight_kg === kg);
    if (exact) return exact.amount_inr_paise;
    let lo = anchors[0]!;
    let hi = anchors[1]!;
    if (kg > anchors[anchors.length - 1]!.weight_kg) {
      lo = anchors[anchors.length - 2]!;
      hi = anchors[anchors.length - 1]!;
    } else if (kg >= anchors[0]!.weight_kg) {
      hi = anchors.find((a) => a.weight_kg > kg)!;
      lo = [...anchors].reverse().find((a) => a.weight_kg < kg)!;
    }
    const slope = (hi.amount_inr_paise - lo.amount_inr_paise) / (hi.weight_kg - lo.weight_kg);
    return Math.round((lo.amount_inr_paise + slope * (kg - lo.weight_kg)) / 100) * 100;
  };
  out.push(...anchors);
  for (let i = 1; i * STEP <= toKg; i++) {
    const kg = Math.round(i * STEP * 1000) / 1000;
    if (anchors.some((a) => a.weight_kg === kg)) continue;
    out.push({
      carrier,
      service,
      destination: dest,
      weight_kg: kg,
      amount_inr_paise: priceAt(kg),
      source: `DERIVED PLACEHOLDER: straight-line between/beyond ${publishedSource(anchors[0]!)} anchor weights (${anchors.map((a) => a.weight_kg).join(', ')} kg). Not the carrier's tariff.`,
      checked_on: checkedOn,
    });
  }
}
out.sort((a, b) => a.destination.localeCompare(b.destination) || a.weight_kg - b.weight_kg);
writeFileSync(path, `${JSON.stringify({ ...card, rates: [...others, ...out] }, null, 2)}\n`);
console.log(`${carrier}/${service}: ${mine.length} → ${out.length} rows (${out.filter((r) => r.source.startsWith('DERIVED')).length} derived placeholders).`);
