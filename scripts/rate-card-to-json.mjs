// Converts a filled rate-card CSV (docs/templates/rate-card-template.csv) into the per-carrier
// `rateCard` JSON that Admin → Configuration → Carriers accepts. Prices in the CSV are in
// rupees; output is paise. Rows without a price are skipped (with a warning).
//   node scripts/rate-card-to-json.mjs rates.csv > rate-cards.json
// Columns: carrier,zone,countries(;-separated),min_days,max_days,from_kg,up_to_kg,amount_inr,rate_per_kg_inr
// One row per weight step. Give amount_inr (fixed price up to up_to_kg) OR rate_per_kg_inr.
// from_kg is only for the first step of a service with a minimum weight.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/rate-card-to-json.mjs <rates.csv>'); process.exit(2); }

const errors = [];
const warnings = [];
const num = (v) => (v === '' || v === undefined ? undefined : Number(v));
const paise = (rupees) => Math.round(rupees * 100);

const [head, ...lines] = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
const cols = head.split(',').map((c) => c.trim());
const carriers = {};

lines.forEach((line, i) => {
  const at = `row ${i + 2}`;
  const r = Object.fromEntries(line.split(',').map((v, k) => [cols[k], v.trim()]));
  const amount = num(r.amount_inr), perKg = num(r.rate_per_kg_inr), upTo = num(r.up_to_kg);
  if (amount === undefined && perKg === undefined) return warnings.push(`${at}: ${r.carrier}/${r.zone} has no price, skipped`);
  if ((amount === undefined) === (perKg === undefined)) return errors.push(`${at}: give exactly one of amount_inr or rate_per_kg_inr`);
  if (!(upTo > 0)) return errors.push(`${at}: up_to_kg must be > 0`);
  if (!((amount ?? perKg) > 0)) return errors.push(`${at}: price must be > 0`);
  const min = num(r.min_days), max = num(r.max_days);
  if (!(min > 0) || !(max >= min)) return errors.push(`${at}: min_days/max_days required and max >= min`);
  const zones = (carriers[r.carrier] ??= {});
  const z = (zones[r.zone] ??= { zone: r.zone, countries: r.countries.split(';').map((c) => c.trim().toUpperCase()), steps: [], estimatedDays: { min, max } });
  const prev = z.steps.at(-1);
  if (prev && upTo <= prev.upToKg) return errors.push(`${at}: up_to_kg must increase within ${r.carrier}/${r.zone}`);
  const fromKg = num(r.from_kg);
  if (fromKg !== undefined && (z.steps.length > 0 || fromKg > upTo)) return errors.push(`${at}: from_kg only on the first step and must be <= up_to_kg`);
  z.steps.push({ ...(fromKg !== undefined && { fromKg }), upToKg: upTo, ...(amount !== undefined ? { amountInr: paise(amount) } : { ratePerKgInr: paise(perKg) }) });
});

// A country may appear in only one zone per carrier (the engine uses the first match).
for (const [carrier, zones] of Object.entries(carriers)) {
  const seen = new Map();
  for (const z of Object.values(zones)) for (const c of z.countries) {
    if (seen.has(c)) errors.push(`${carrier}: ${c} is in both ${seen.get(c)} and ${z.zone}`);
    seen.set(c, z.zone);
  }
}

warnings.forEach((w) => console.error(`warning: ${w}`));
if (errors.length) { errors.forEach((e) => console.error(`error: ${e}`)); process.exit(1); }
console.log(JSON.stringify(Object.fromEntries(Object.entries(carriers).map(([c, z]) => [c, Object.values(z)])), null, 2));
