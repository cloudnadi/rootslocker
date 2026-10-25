/**
 * Writes the "Can I ship this?" starter rules as a verification checklist and a spreadsheet:
 *   npm run ship-check:checklist
 *   → docs/ship-check-rules-to-verify.md   (Markdown checklist)
 *   → docs/ship-check-rules.csv            (same data, for Excel / Google Sheets)
 */
import { writeFileSync } from 'node:fs';
import { SHIP_RULE_SEED, SHIP_RULE_SEED_RESEARCHED } from '../shared/src/ship-check-seed';

const TYPE = { EXPORT: 'India export', IMPORT: 'Japan import', CARRIER: 'Carrier' } as const;
const EVIDENCE = ['OFFICIAL/SECONDARY', 'OFFICIAL (indirect)', 'OFFICIAL', 'SECONDARY', 'ASSUMPTION', 'OUR POLICY'];
const evidenceOf = (notes = '') => EVIDENCE.find((e) => notes.startsWith(e)) ?? 'ASSUMPTION';
const cell = (s = '') => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const csv = (s = '') => `"${s.replace(/"/g, '""')}"`;

const count = (e: string) => SHIP_RULE_SEED.filter((r) => evidenceOf(r.internalNotes).startsWith(e)).length;

const md = [
  '# "Can I ship this?" — starter rules to verify',
  '',
  `Generated from \`shared/src/ship-check-seed.ts\` (\`npm run ship-check:checklist\`). Researched ${SHIP_RULE_SEED_RESEARCHED}`,
  'by web search of official sources; see [ship-check-research.md](ship-check-research.md) for the findings.',
  '',
  '**Every rule is still unverified.** Customers see "❓ Needs review" for a rule until you open the source,',
  'confirm the status and the customer-facing explanation, and mark it verified in **Admin → Can I Ship rules**.',
  '',
  'Evidence: **OFFICIAL** = found on the government or carrier page (via search extracts); **SECONDARY** = news,',
  'trade or guide sites reporting the rule; **ASSUMPTION** = nothing specific found, our best judgement;',
  '**OUR POLICY** = RootsLocker’s own FAQ policy. Start with SECONDARY and ASSUMPTION rows.',
  '',
  `${SHIP_RULE_SEED.length} rules: ${count('OFFICIAL')} official, ${count('SECONDARY')} secondary, ${count('ASSUMPTION')} assumptions, ${count('OUR POLICY')} our policy.`,
  '',
  '| ✔ | HS prefix | Type | Country | Draft status | Category | Shown to customers once verified | Evidence | Research notes / to check | Source |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...SHIP_RULE_SEED.map((r) =>
    `| ☐ | \`${r.hsPrefix}\` | ${TYPE[r.ruleType]} | ${r.country} | ${r.status} | ${cell(r.label)} | ${cell(r.explanation)} | ${evidenceOf(r.internalNotes)} | ${cell(r.internalNotes)} | ${r.sourceUrl ? `[link](${r.sourceUrl})` : '—'} |`,
  ),
  '',
].join('\n');

const sheet = [
  ['verified', 'hs_prefix', 'rule_type', 'country', 'status', 'category', 'explanation', 'evidence', 'internal_notes', 'source_url', 'last_verified_date'].join(','),
  ...SHIP_RULE_SEED.map((r) =>
    ['FALSE', csv(r.hsPrefix), r.ruleType, r.country, r.status, csv(r.label), csv(r.explanation), csv(evidenceOf(r.internalNotes)), csv(r.internalNotes), csv(r.sourceUrl), ''].join(','),
  ),
  '',
].join('\n');

writeFileSync('docs/ship-check-rules-to-verify.md', md);
writeFileSync('docs/ship-check-rules.csv', `\ufeff${sheet}`); // BOM so Excel reads UTF-8 (’, ₹)
console.log(`Wrote ${SHIP_RULE_SEED.length} rules to docs/ship-check-rules-to-verify.md and docs/ship-check-rules.csv`);
