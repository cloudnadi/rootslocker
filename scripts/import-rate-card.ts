/**
 * Imports a carrier's rate card (CSV) into shared/src/data/rate-card.json.
 *
 *   npm run rates:import -- --csv dhl.csv --carrier DHL --service "Express Worldwide" \
 *        --source "DHL Express Service & Rate Guide India 2026" --checked-on 2026-11-02 [--replace]
 *
 * CSV columns: destination (2-letter code), weight_kg (every 0.5 kg step), amount_inr (rupees, as in the tariff).
 * The service must already be listed under "services" in the JSON (add its carrier, source, volumetric
 * rule and fuel surcharge there first). --replace removes the service's existing rows before importing.
 * Run `npm run rates:validate` afterwards.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mergeRateRows, parseRateCsv, rateCardServiceId, type RateCardFile } from '../shared/src/rate-card';

const args = process.argv.slice(2);
const value = (name: string): string => {
  const i = args.indexOf(`--${name}`);
  if (i < 0 || !args[i + 1]) throw new Error(`Missing --${name}. See the header of scripts/import-rate-card.ts.`);
  return args[i + 1]!;
};

const cardPath = resolve('shared/src/data/rate-card.json');
const card = JSON.parse(readFileSync(cardPath, 'utf8')) as RateCardFile;
const meta = { carrier: value('carrier'), service: value('service'), source: value('source'), checkedOn: value('checked-on') };
if (!card.services.some((s) => rateCardServiceId(s) === `${meta.carrier}/${meta.service}`)) {
  throw new Error(`"${meta.carrier}/${meta.service}" is not listed under "services" in ${cardPath}. Add it first (carrier name, source, volumetric rule).`);
}
const rows = parseRateCsv(readFileSync(resolve(value('csv')), 'utf8'), meta);
const next = mergeRateRows(card, rows, { replaceService: args.includes('--replace') });
writeFileSync(cardPath, `${JSON.stringify(next, null, 2)}\n`);
console.log(`Imported ${rows.length} rows for ${meta.carrier}/${meta.service} (${card.rates.length} → ${next.rates.length} rows in total).`);
