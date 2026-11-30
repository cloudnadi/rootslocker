/**
 * Checks the rate card (shared/src/data/rate-card.json) and exits 1 on any problem.
 *
 *   npm run rates:validate            gaps, duplicates, order, sources and dates
 *   npm run rates:validate:launch     the same, plus every 0.5 kg step from 0.5 to 30 kg for the launch
 *                                     destinations (JP, US, GB, CA, AU, AE) on every service
 *   --file <path>                     check another file;  --to <kg> --from <kg>  change the launch range
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { missingWeights, rateCardServiceId, validateRateCard, type RateCardFile } from '../shared/src/rate-card';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string, fallback: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1]! : fallback);

const path = resolve(value('file', 'shared/src/data/rate-card.json'));
const file = JSON.parse(readFileSync(path, 'utf8')) as RateCardFile;
const launch = flag('launch');
const fromKg = Number(value('from', '0.5'));
const toKg = Number(value('to', '30'));

console.log(`Rate card: ${path}`);
console.log(`Services: ${file.services.map(rateCardServiceId).join(', ') || '(none)'}   Rows: ${file.rates.length}\n`);

const groups = new Map<string, number[]>();
for (const r of file.rates) (groups.get(`${r.carrier}/${r.service}/${r.destination}`) ?? groups.set(`${r.carrier}/${r.service}/${r.destination}`, []).get(`${r.carrier}/${r.service}/${r.destination}`)!).push(r.weight_kg);
console.log('Carrier / service / destination       rows   min kg   max kg   gaps');
for (const [k, kgs] of [...groups].sort()) {
  const sorted = [...kgs].sort((a, b) => a - b);
  console.log(`${k.padEnd(36)}${String(sorted.length).padStart(5)}${String(sorted[0]).padStart(9)}${String(sorted[sorted.length - 1]).padStart(9)}   ${missingWeights(sorted, 0.5).length}`);
}

const issues = validateRateCard(file, launch ? { require: { destinations: ['JP', 'US', 'GB', 'CA', 'AU', 'AE'], fromKg, toKg, serviceTypes: ['ECONOMY', 'EXPRESS'] } } : {});
console.log(`\n${launch ? `Launch check (every 0.5 kg step ${fromKg}–${toKg} kg, JP US GB CA AU AE, Economy and Express)` : 'Check'}: ${issues.length ? `${issues.length} problem(s)` : 'OK'}`);
for (const i of issues) console.log(`  ✗ [${i.code}] ${i.where}: ${i.message}`);
// Fuel surcharges change monthly: warn (without failing) when the figure on file is getting old.
for (const svc of file.services) {
  const f = svc.fuel_surcharge;
  if (svc.fuel_included) continue; // the rates already include fuel: the calculator says so, no separate figure needed
  if (!f) console.log(`\n  ! ${rateCardServiceId(svc)}: no fuel surcharge on file; the calculator says it is not included.`);
  else if (Date.now() - Date.parse(f.as_of) > 35 * 86_400_000) console.log(`\n  ! ${rateCardServiceId(svc)}: fuel surcharge (${f.pct}%) is from ${f.as_of}; check the carrier's current figure.`);
}
process.exit(issues.length ? 1 : 0);
