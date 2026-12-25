# Payments (Razorpay)

RootsLocker charges customers through **Razorpay Standard Checkout**, with the **MANUAL**
provider (finance records bank transfers / payment links) as the automatic fallback.

## How a payment works

1. A customer approves a quotation (or places a Shop / gift order). The backend creates a
   **Razorpay Order** for the exact quoted amount and currency (`POST /v1/orders`, with our
   payment id in `notes`).
2. On **Account → Payments** the customer clicks **Pay now**. Razorpay's checkout opens in a
   window on our site (card, UPI, net banking, wallets). Card details go to Razorpay only.
3. Razorpay returns `order_id`, `payment_id` and a **signature**. The browser sends them to
   `POST /me/payments/{id}/razorpay/confirm`; the backend recomputes
   `HMAC-SHA256(order_id|payment_id, key secret)` and only then marks the payment **Paid**.
4. Razorpay also calls our **webhook** (`POST https://api.<domain>/public/webhooks/razorpay`),
   signed with the webhook secret. It confirms the same payment server-to-server, so a payment
   is recorded even if the customer closes the browser. Deliveries are idempotent, and a
   payment is never marked paid if Razorpay reports a different amount or currency
   (`payment.amount_mismatch` in the audit log).
5. Paid → the order is marked paid and whatever was bought moves on (shipment packing, gift
   preparation, purchase), and the customer is e-mailed.

**Payments created while Razorpay was not set up** (they show manual instructions) can be moved to Razorpay once it is ready: **Pay online instead** on the payment card (`POST /me/payments/{id}/pay-online`). It keeps the same payment, amount and currency, creates the Razorpay order for it, and then **Pay now** appears. It is only offered while the payment is still Pending and Razorpay is ready for its currency, and never after finance has recorded a payment. The customer is told not to use it if they already paid by bank transfer.

A failed attempt keeps the payment **Pending** (the Razorpay order stays open) and shows the
reason, so the customer can simply press **Pay now** again.

If Razorpay cannot **start** the payment at all (an outage, wrong keys, a timeout), the payment is
still recorded, as **Failed** ("We could not start the payment"). The customer sees it under
Payments and on the quotation, with **Try again**, which restarts that same payment (see
[BUG-011](bugfixes/BUG-011.md)).

**Walk-in quotes** (Admin → Walk-in quotes) use the same Razorpay account, keys and webhook without a customer account or order: the payment page creates one Razorpay order per quote with `notes.paymentId = walkin:<quote id>`, verifies the browser's signature the same way, and the webhook pays the quote if the customer closes the page. Then the GST invoice is issued and e-mailed. See the [admin guide](admin-guide.md#walk-in-quotes-and-invoices). Refund a walk-in payment from the Razorpay Dashboard for now.

**Refunds** issued in Admin → Payments are sent to Razorpay (`POST /v1/payments/{pay_id}/refund`).

## Placeholders and the automatic fallback

Terraform creates the secret **`rootslocker-<env>/payment-providers`** with placeholder values:

```json
{ "razorpay": { "keyId": "rzp_test_PLACEHOLDER", "keySecret": "PLACEHOLDER", "webhookSecret": "PLACEHOLDER" } }
```

While any value contains `PLACEHOLDER` — or `payment_provider` is `MANUAL` — new payments use the
MANUAL provider, and Admin → Configuration shows a warning if Razorpay is selected but not ready.
Terraform never overwrites the secret after creating it (`ignore_changes`), and real keys never go
in Git, Terraform variables or state.

## Going live with Razorpay

1. **Razorpay account:** complete KYC. For customers paying in foreign currencies, ask Razorpay
   to enable **International Payments** and the currencies you quote in.
2. **API keys:** Razorpay Dashboard → *Account & Settings → API Keys* → generate. Use **Test
   mode** keys (`rzp_test_…`) in dev/staging and **Live** keys (`rzp_live_…`) only in production.
3. **Webhook:** Dashboard → *Webhooks → Add new webhook*:
   - URL: `https://api.dev.rootslocker.com/public/webhooks/razorpay` (per environment)
   - Secret: a long random string (e.g. `openssl rand -hex 32`)
   - Events: `payment.captured`, `order.paid`, `payment.failed`
4. **Store the keys** (replace values; run once per environment):
   ```bash
   aws secretsmanager put-secret-value --secret-id rootslocker-dev/payment-providers \
     --secret-string '{"razorpay":{"keyId":"rzp_test_xxx","keySecret":"xxx","webhookSecret":"xxx"}}'
   ```
5. **Switch the provider** in `infrastructure/envs/<env>/terraform.tfvars` and apply:
   ```hcl
   payment_provider    = "RAZORPAY"
   razorpay_currencies = ["INR"]            # add e.g. "USD", "GBP", "EUR", "AED", "SGD", "AUD" once enabled
   ```
   Lambdas pick up key changes within 5 minutes without a redeploy.
6. **Payment capture:** in the Razorpay Dashboard set payments to be **captured automatically**
   (Account & Settings → Payment capture). Orders are only confirmed on capture.
7. **Test** with Razorpay's test cards/UPI in dev, including a refund and a failed payment.

### Currencies

Only currencies listed in `razorpay_currencies` go through Razorpay; anything else (e.g. a
currency your Razorpay account cannot accept) falls back to MANUAL. Amounts are sent in the
currency's smallest unit, exactly as stored on the quotation. Before adding a zero-decimal
currency such as **JPY**, confirm in Razorpay's currency documentation that its expected unit
matches (RootsLocker stores JPY with no decimals).

## Security notes

- The key secret and webhook secret are read from Secrets Manager only by the public, customer
  and admin API functions (IAM `secretsmanager:GetSecretValue` on that one secret).
- The browser only ever receives the **key id** and the Razorpay **order id**.
- The site's Content-Security-Policy allows `checkout.razorpay.com` (script),
  `api.razorpay.com` (iframe/XHR) and `lumberjack.razorpay.com` (Razorpay telemetry) only.
- Finance can still record a payment manually in Admin → Payments (e.g. if Razorpay and the
  customer confirm a capture that never reached us).
- A customer who pays us directly without approving their quotation: open it in Admin → Quotations and use
  **Approve for the customer**. Finance permission (`payments:write`) can record the money in the same step;
  other staff approve it as awaiting the transfer, and Finance records it in Admin → Payments.
