# "Can I ship this?" checker

Customers type a product name or description, or paste a product link (Amazon.in, Flipkart,
Nykaa…), choose a destination country (and optionally a quantity), and get one of five results:

| Rule status | Shown as |
| --- | --- |
| `prohibited` | ❌ **We can't ship this to <country>** |
| `restricted` | ❌ **We can't ship this to <country>** |
| `needs_review` | ❓ **We need to check this** |
| `limited` | ⚠️ **Allowed, with limits** |
| `allowed` | ✅ **Allowed** |

Every result lists the matching rules' customer explanations grouped as **India export**,
**Destination customs** and **Carrier**, any country notice as a banner, the disclaimer *"This is an
indicative result, not a guarantee. Customs and carrier rules change. We'll confirm before you
buy."*, and a WhatsApp button (`https://wa.me/917994972262`) prefilled with the product, HS code,
destination and result. Errors (AI down, link unreadable, rate limit) also show the WhatsApp button.

Destinations: **JP, US, CA, GB, AU, AE** and the **EU** (27 member states). Customers pick a
country, never "EU"; a member state uses the EU rules unless it has its own rule for that category.

Where it appears:

- **Public page** `/can-i-ship-this/`. Supports `?q=<product>&country=DE` links.
- **"Can I send X to Y?" pages** `/can-i-ship-this/<product>-to-<country>/` — see [below](#can-i-send-x-to-y-pages).
- **My shopping list** `/account/shopping-list/` (signed in) — see below.
- **Shopping requests** and **Expect a package**: a per-item check against the customer's saved
  destination; ❌ items need a tick to continue, nothing is blocked or removed.
- **Consolidation**: ❌ items in the selection show a warning before the shipment is requested.
- **Admin → Can I Ship rules** — see below.

## How it works

1. **Classification** — `backend/src/integrations/hs-classifier.ts`. The `HsClassifier` interface
   returns `{ hsCode, description, confidence, alternatives[≤2], category }`, where `category` is one
   of the admin categories (listed in the prompt) or `other`. The Anthropic implementation uses the
   official SDK with structured output, server-side only; the model comes from `ANTHROPIC_MODEL`
   (default `claude-sonnet-5-5`). Results are cached for 30 days by normalised product text.
   To use another classifier, implement `HsClassifier` and wire it in `backend/src/container.ts`.
2. **Product links** — `backend/src/integrations/product-page.ts` reads only the title and
   description of HTTPS pages on the configured shop domains (redirects re-checked, private
   addresses refused, 4 s / 600 KB). An unreadable page asks the customer for the product name.
3. **Category** — the customer's correction, else the AI's category, else the category whose HS
   prefix matches the code most specifically (ties: all of them, strictest wins).
4. **Rules** — `shared/src/ship-check.ts` (pure, unit-tested). For that category it takes the
   **export** rule (`IN`), the **import** rule (the country's own, else `EU` for members) and the
   **carrier** rule (`ALL`), and the strictest wins:
   `prohibited > restricted > needs_review > limited > allowed`.
   - An **unverified** rule counts as `needs_review` (❓).
   - **No import rule** or **low AI confidence** → ❓. Nothing is ✅ by default.
   - **Quantity** above a verified per-piece limit (e.g. Japan cosmetics, 24 per item) → ⚠️
     "Japan allows up to 24 pieces per item; you have 30". The item is not blocked.

Results are always computed on the server from the current rules.

## Shopping list

`/account/shopping-list/` — the customer is asked for a destination once (suggested from their
address) and can change it; changing it re-checks every item. Items are checked in the background
(SQS queue + `ship-check-worker` Lambda; inline when running locally) and show **Checking…** until
done. Each item has a status badge (tap for the full result), quantity, and a **category
correction**. A summary bar and **Check all items** sit above the list.

Each saved result stores the rule ids and versions used. Editing, verifying, importing or deleting a
rule, category, destination or EU membership marks affected items **stale** and re-checks them.

Selecting items and **Ask us to buy** creates a shopping request. ❌ items trigger a warning the
customer must acknowledge; nothing is removed. ❓ items in a request go to the staff **Review queue**.

## Data

Stored in DynamoDB. Seed shape: `rootslocker_seed_rules.json` (also the export/import format).

| Entity | Key | Fields |
| --- | --- | --- |
| Rule | `${rule_type}.${country}.${category}` e.g. `import.JP.cosmetics` | `ruleType` (export/import/carrier), `country` (IN / destination / EU / ALL), `category`, `status`, `customerExplanation`, `internalNotes` (admin only), `sourceUrl`, `researchConfidence`, `maxQuantity`, `verified`, `lastVerifiedDate`, `verifiedBy`, `version` |
| Category | `id` | `name`, `hsPrefixes` |
| Destination | `code` | `name`, `active` |
| EU members | — | list of country codes |
| Notice | `id` | `country`, `severity`, `text`, `sourceUrl`, `verified`, `active`, `internalNotes` |
| Source | `key` | `url` |

## Admin → Can I Ship rules

Staff with the `shipcheck:manage` permission (SUPER_ADMIN, OPERATIONS, CONTENT_MANAGER) can:

- **Rules** — filter, add, edit, delete; **Mark verified** records your name and today's date.
  **Test a product** shows what customers would get (HS code and/or category, country, quantity).
- **To verify** — unverified rules, low research confidence first, with source links.
- **Needs re-verification** — verified rules last checked more than 6 months ago.
- **Categories & countries** — categories and HS prefixes, destinations, EU members, notices, sources.
- **Review queue / Flagged items** (`shopping:read`; review needs `shopping:write`) — shopping-list
  items needing a decision, filterable by status and destination; the team's result is shown to the customer.
- **Search log** — most searched products and the most common ❓ categories (by destination). Only
  anonymised product text is stored; entries expire after 12 months.
- **Import / export** — download JSON; upload with **Add missing** (keeps existing) or **Merge**
  (overwrites); **Load starter dataset**.
- **Settings** — WhatsApp number, daily AI limit, shop domains.

Every change is optimistic-locked where it matters and recorded in the audit log.

**Adding a destination** needs only admin data: add the destination, its import rules (and any
notice), verify them, and it appears for customers. **Verifying a rule**: open its source, confirm
or edit the status and explanation, then **Mark verified**. Open issues in the seed data are listed
in [`RULES_TO_REVIEW.md`](../RULES_TO_REVIEW.md); earlier Japan research is in
[ship-check-research.md](ship-check-research.md).

## "Can I send X to Y?" pages

Search-friendly pages, one per product × country, built at build time from the checker rules:

| Route | What it shows |
| --- | --- |
| `/can-i-ship-this/<product>-to-<country>/`, e.g. `ghee-to-uk` | H1 question, short answer, intro, "Rules last checked" date, any active country notice, the checker's own result panel (verdict, each rule's customer explanation grouped as India export / Destination customs / Carrier, quantity limits, disclaimer, WhatsApp and email), a checker box prefilled with `?q=<product>&country=<code>`, and calls to action: **Ask us to buy** and the shipping calculator for ✅/⚠️, "what to send instead" and `/prohibited-items/` for ❌ |
| `/can-i-ship-this/to/<country>/`, e.g. `to/uk` | Every published topic for that country with its verdict |

Links to published topics also appear on `/can-i-ship-this/`, `/onam/`, `/diwali/` (topics tagged for the festival)
and `/prohibited-items/` (❌ topics). Each topic page has its own title, meta description, canonical URL and FAQPage
structured data, and published topics and hubs are in the sitemap.

- **Topics** are defined in `shared/src/ship-check-topics.ts` (product key, the search that prefills the checker,
  checker category, countries, "instead" products, festival pages). The words are in
  `frontend/src/i18n/site-en.ts` under `site.shipTopics`. Each topic's search must classify by name to the topic's
  category (`shared/src/ship-check-products.ts`; a unit test checks this), so the checker box gives the same answer.
- **Verdicts** are computed with the checker's own `evaluateShipCheck` (export `IN`, the country's import rule or
  `EU` for members, carrier `ALL`, strictest wins), so a page never disagrees with the live checker. A backend test
  runs every topic through the live checker to prove it.
- **Verified only.** A topic is published only when it has an import rule for its country (or the EU) **and every
  rule it uses is verified**. Otherwise it gets no page, no sitemap entry and no link anywhere. The build log lists
  each topic as `[ship-topics] published …` or `[ship-topics] skipped <slug>: <reason>` (unverified rule ids, or no
  import rule). "Rules last checked" is the oldest `lastVerifiedDate` of the rules a page uses.
- **Data at build time.** `frontend/scripts/snapshot-ship-check.mjs` runs before `next build` and saves
  `frontend/.ship-check/rules.json` from `GET /public/ship-check/rules` (rules, categories, EU members, active
  notices and the WhatsApp number; no internal notes or reviewer names). A deployment build stops if the API can't be
  read, so a sync never deletes published pages by accident. Local and test builds fall back to
  `rootslocker_seed_rules.json`, or read `SHIP_CHECK_FIXTURE=<dataset file>` (the E2E build uses
  `tests/e2e/fixtures/ship-check-topics.json`, where a few rules are marked verified for the test only).

### Republishing after a rule change

Pages change only when the website is rebuilt. After verifying or editing rules in **Admin → Can I Ship rules**, run
**Actions → Publish shop and Can I ship pages → Run workflow** for the environment (or deploy). The job summary lists
the topics published and skipped. A newly verified topic gets its page and sitemap entry; a topic whose rule is
edited back to unverified loses its page at that build. The API must already be deployed with
`/public/ship-check/rules` (any deploy from this release on).

To add a topic, add it to `SHIP_TOPIC_PRODUCTS`, add its words under `site.shipTopics.products`, make sure its
search classifies by name, then verify its rules and republish.

## Cost and abuse controls

- Cached classifications (30 days) and picking an alternative or category cost no AI call.
- **Daily limit** on AI calls (default 500, Settings); over it, results are ❓ with WhatsApp.
- Rate limits: 20 checks per 10 minutes per IP (hashed) and 100 per hour per signed-in customer;
  AWS WAF also limits `/public/ship-check/*`. A shopping list holds up to 50 items.

## Setup and environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Local only (`backend/.env`) | Use the real classifier locally. Without it, local/test runs use an offline keyword matcher. |
| `ANTHROPIC_SECRET_ARN` | Set by Terraform | Secrets Manager secret `rootslocker-<env>/anthropic` holding `{"apiKey": "…"}` |
| `ANTHROPIC_MODEL` | Set by Terraform (`anthropic_model`, default `claude-sonnet-5-5`) | Model for classification |
| `SHIP_CHECK_QUEUE_URL` | Set by Terraform | SQS queue for background shopping-list checks (unset locally → checks run inline) |
| `HS_CLASSIFIER=keyword` | Local only | Force the offline keyword matcher (used by E2E tests) |
| `SHIP_CHECK_IP_LIMIT` | E2E only | Raise the per-IP limit (default 20 per 10 minutes); the E2E config sets 1000 |
| `PRODUCT_PAGES=live` | Local only | Fetch real product pages locally (default: offline stand-in) |

### Seeding

```bash
npm run ship-check:seed            # against the stage in your AWS env (TABLE_NAME etc.)
```

The script is idempotent: it adds anything in `rootslocker_seed_rules.json` that is missing and
never changes existing rules (so your edits and verifications survive). It also retires the old
Japan-only draft rules (writing `ship-check-legacy-backup-<date>.json` if any were edited or
verified) and saves each customer's suggested destination. Locally, `npm run dev` seeds
automatically. The same is available as **Import / export → Load starter dataset**.

### Deploying

1. `npm ci`, `npm run build --workspace backend`, `terraform apply` (adds the SQS queue, its DLQ and
   the `ship-check-worker` Lambda), then `scripts/deploy-frontend.sh <env>`.
2. Store the API key (never in Git or Terraform); Lambdas pick it up within 5 minutes:

   ```bash
   aws secretsmanager put-secret-value --secret-id rootslocker-dev/anthropic \
     --secret-string '{"apiKey":"sk-ant-…"}'
   ```

3. Seed (`npm run ship-check:seed` or **Load starter dataset**), then verify rules. Until rules are
   verified, every result is ❓.

Messages that fail three times land in the `…-ship-check-dlq` queue (Terraform output
`ship_check_dlq_name`); items stay **Checking…** and **Check all items** retries them.
