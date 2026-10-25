# "Can I ship this?" checker

Customers type a product name or description, or paste a product link (Amazon.in, Flipkart,
Nykaa…), choose a destination, and get one of four results:

| Result | When |
| --- | --- |
| ✅ **Allowed** | Export and import have a **verified** "allowed" rule and no carrier rule objects |
| ⚠️ **Allowed with limits** | The strictest verified rule is "limited" — its explanation (quantity cap, quarantine, documents…) is shown |
| ❌ **Not allowed** | A verified rule prohibits it — its explanation is shown |
| ❓ **Needs review** | Low-confidence category, no export/import rule, or any matching rule not yet verified |

Every result shows the disclaimer *"This is an indicative result, not a guarantee. Customs and carrier
rules can change. We'll confirm before you buy."* and a WhatsApp button
(`https://wa.me/917306813737`) prefilled with the product, HS code, destination and result. Errors
(AI down, link unreadable, rate limit) also show the WhatsApp button.

Where it appears:

- **Public page** `/can-i-ship-this/` (linked from the header, footer and shipping calculator).
  Supports `?q=<product>&country=JP` links, e.g. from WhatsApp or Instagram.
- **Shopping requests** and **Expect a package** (signed in): a "Can this ship to Japan?" check per
  item. Unchecked items are checked automatically on submit. Items the checker says are "not
  allowed" need the customer to tick a confirmation; nothing is ever blocked outright.
- **Admin → Shopping requests / Locker item**: the saved result per item, with **Re-run check**,
  **Confirm result** and **Override…** (correct result + note, shown to the customer).

## How it works

1. **HS code suggestion** — `backend/src/integrations/hs-classifier.ts`. The `HsClassifier`
   interface returns `{ hsCode, description, confidence, alternatives[≤2] }`. The Anthropic
   implementation uses the official SDK with structured output (Zod schema), `effort: low`, and
   server-side refusal fallbacks; output is re-validated (6 digits, ≤ 2 distinct alternatives).
   To use Zonos / Avalara / Easyship instead, add another class implementing `HsClassifier` and wire
   it in `backend/src/container.ts` — nothing else changes.
2. **Product links** — `backend/src/integrations/product-page.ts` reads the page title and
   description only for HTTPS links on the configured shop domains; every redirect is re-checked,
   private/internal addresses are refused, and reads are capped at 4 s and 600 KB. Blocked or
   unreadable pages ask the customer to type the product name.
3. **Rules** — `shared/src/ship-check.ts` (pure, unit-tested). For each of *India export*,
   *destination import* and *carrier*, the most specific prefix wins (6 → 4 → 2 digits); the three
   outcomes are combined and the strictest wins. Carrier rules are a refusal list (no carrier rule =
   no objection); export and import need a matching rule. Unverified rules never show their text to
   customers.

The verdict is always computed on the server from the current rules — never taken from the browser.

## Rules

Stored in DynamoDB (`SHIP_RULE` items), one per rule:

| Field | Meaning |
| --- | --- |
| `hsPrefix` | 2, 4 or 6 digits |
| `country` | `IN` for export rules; the destination (e.g. `JP`) for import; a destination or `*` (all) for carrier |
| `ruleType` | `EXPORT` / `IMPORT` / `CARRIER` |
| `status` | `ALLOWED` / `LIMITED` / `PROHIBITED` |
| `label` | Category name for the admin list |
| `explanation` | Customer-facing text (shown only once verified) |
| `internalNotes` | Never shown to customers |
| `sourceUrl`, `lastVerifiedDate`, `verified` | Where it was checked, when, and whether customers see it |

### Editing rules (Admin → Can I Ship rules)

Staff with **SUPER_ADMIN**, **OPERATIONS** or **CONTENT_MANAGER** roles can add, edit, delete and
verify rules. Changes apply to the next search immediately (no cache), are optimistic-locked (two
people editing the same rule cannot overwrite each other) and are recorded in the audit log.

- **Load latest starter rules** adds the India → Japan starter set and refreshes starter rules nobody has edited or verified with the latest researched text. Rules your team edited or verified are never overwritten.
  All starter rules are **unverified drafts** — see
  [ship-check-rules-to-verify.md](ship-check-rules-to-verify.md) for the checklist with sources and evidence levels,
  [ship-check-rules.csv](ship-check-rules.csv) for the same data as a spreadsheet, and
  [ship-check-research.md](ship-check-research.md) for the research findings.
- **Mark verified** (or edit → tick *Verified*, set the date) makes a rule's result visible to customers.
- **Test an HS code** shows what customers would get with the current rules.
- **Search log** shows the most searched products and categories and **categories with no rule yet**
  (with an "Add rule" shortcut) for the last 7–365 days. It stores only the product text (e-mail
  addresses, phone/order numbers and URL query strings removed), HS code, result, destination and
  time — no names, IPs or accounts. Entries expire after 12 months.
- **Settings** (configuration access required): destinations offered, WhatsApp number, daily AI
  limit, shop domains whose links may be read.

To add a destination: add its import (and any carrier) rules, verify them, then add the country code
under Settings → Destinations.

## Cost controls

- Classifications are cached for 30 days by normalised product text — repeat searches are free.
- **Daily limit** on AI calls (default 500, Settings). Over the limit, customers get "Needs review" + WhatsApp.
- Per visitor: 20 checks per 10 minutes (hashed IP, counter expires within a day); per signed-in
  customer: 100 per hour. AWS WAF also blocks more than 60 requests per 5 minutes per IP to `/public/ship-check/*`.
- Picking an alternative category re-runs the rules only (no AI call).

## Setup and environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Local only (`backend/.env`) | Use the real classifier locally. Without it, local/test runs use an offline keyword matcher. |
| `ANTHROPIC_SECRET_ARN` | Set by Terraform | Secrets Manager secret `rootslocker-<env>/anthropic` holding `{"apiKey": "…"}` |
| `ANTHROPIC_MODEL` | Set by Terraform (`anthropic_model`, default `claude-sonnet-5-5`) | Model for HS suggestions |
| `HS_CLASSIFIER=keyword` | Local only | Force the offline keyword matcher (used by E2E tests) |
| `PRODUCT_PAGES=live` | Local only | Fetch real product pages locally (default: offline stand-in) |

### Deploying

1. Deploy as usual (`npm run build --workspace backend`, `terraform apply`, `scripts/deploy-frontend.sh <env>`).
   Terraform creates the `…/anthropic` secret with a **PLACEHOLDER** value; until it is replaced, every
   search shows "Needs review" with the WhatsApp button.
2. Create an API key at <https://console.anthropic.com/> and store it (never in Git or Terraform):

   ```bash
   aws secretsmanager put-secret-value --secret-id rootslocker-dev/anthropic \
     --secret-string '{"apiKey":"sk-ant-…"}'
   ```

   The Lambdas pick it up within 5 minutes.
3. In **Admin → Can I Ship rules**, click **Load latest starter rules**, then verify rules from the checklist.

To change the model, set `anthropic_model` in the stack (e.g. in `infrastructure/envs/<env>/main.tf`)
and apply.
