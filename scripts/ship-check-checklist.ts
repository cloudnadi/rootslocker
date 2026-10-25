/**
 * Prints the "Can I ship this?" starter rules as a Markdown verification checklist.
 *   npm run ship-check:checklist   (writes docs/ship-check-rules-to-verify.md)
 */
import { SHIP_RULE_SEED } from '../shared/src/ship-check-seed';

const TYPE = { EXPORT: 'India export', IMPORT: 'Japan import', CARRIER: 'Carrier' } as const;
const cell = (s = '') => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

const lines = [
  '# "Can I ship this?" — starter rules to verify',
  '',
  'Generated from `shared/src/ship-check-seed.ts` (`npm run ship-check:checklist`). **Every rule below is an',
  'unverified draft written from general knowledge, not from checked regulations.** Customers see',
  '"❓ Needs review" for a rule until you check it and mark it verified in **Admin → Can I Ship rules**.',
  '',
  'For each rule: open the source, confirm the status (allowed / limited / prohibited) and the',
  'customer-facing explanation, correct anything that is wrong, then tick **Verified** and set the date.',
  'The "To check" column is the internal note saved with the rule.',
  '',
  '| ✔ | HS prefix | Type | Country | Draft status | Category | Draft explanation (shown to customers once verified) | To check | Source |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...SHIP_RULE_SEED.map((r) =>
    `| ☐ | \`${r.hsPrefix}\` | ${TYPE[r.ruleType]} | ${r.country} | ${r.status} | ${cell(r.label)} | ${cell(r.explanation)} | ${cell(r.internalNotes)} | ${r.sourceUrl ? `[link](${r.sourceUrl})` : 'Our own policy'} |`,
  ),
  '',
  `${SHIP_RULE_SEED.length} rules.`,
  '',
];
process.stdout.write(lines.join('\n'));
