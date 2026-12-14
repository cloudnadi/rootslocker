# WhatsApp

Status updates (shipment dispatched, package received, payment, etc.) are sent over the
**WhatsApp Business Cloud API** as an extra notification channel. Code:
`backend/src/integrations/whatsapp.ts`; it plugs into `notify()` via `NotificationChannelSender`.

## How it behaves

- Every notification event can go to WhatsApp, using the same (admin-editable) copy as e-mail.
- Sent only when the customer ticked **WhatsApp** under Profile → notification preferences **and**
  has a phone number. Numbers are normalised to digits with country code (bare 10-digit = India).
- A failure (no number, not configured, Meta error) is logged and never breaks the business action.
- With no credentials configured, nothing is sent. Locally, messages are captured in an in-memory outbox.

## Meta setup (one-off, done by the business owner)

1. Create a Meta Business account and a WhatsApp Business app; add and verify a sending number.
2. Create a **Utility** template named `rootslocker_update`, language `en`, body:
   `{{1}}` newline newline `{{2}}` newline newline `— RootsLocker`. Wait for approval.
   (Different name/language: set `WHATSAPP_TEMPLATE_NAME` / `WHATSAPP_TEMPLATE_LANGUAGE`.)
3. Create a **System User** permanent access token with `whatsapp_business_messaging`.
4. Put the real values into the `<prefix>/whatsapp` secret (Terraform creates it with PLACEHOLDER
   values and never overwrites yours):
   `aws secretsmanager put-secret-value --secret-id <prefix>/whatsapp --secret-string '{"whatsapp":{"accessToken":"…","phoneNumberId":"…"}}'`
   Picked up within five minutes, no redeploy. Until then nothing is sent.

Terraform (`stack/main.tf`, `modules/lambda`) creates the KMS-encrypted secret, grants read access to
`public-api`, `customer-api`, `admin-api` and `scheduled-jobs` only, and sets `WHATSAPP_SECRET_ARN` and
`WHATSAPP_TEMPLATE_NAME` (stack variable `whatsapp_template_name`, default `rootslocker_update`).

## Promotions

Admin → **WhatsApp promotions** (`promotions:manage`: super admin and content manager).

1. In Meta Business Manager create a **Marketing** template per campaign (e.g. `diwali_offer`) and
   wait for approval. Body parameters are `{{1}}`, `{{2}}`…; they are filled from the "Template
   parameters" lines, in order. `{{name}}` inside a line becomes the customer's first name.
2. Create the campaign (name, exact template name, language, optional country filter). The page shows
   how many customers it would reach.
3. **Send.** Only customers who are active, have a valid phone number and ticked **both** WhatsApp and
   "News and festival offers" are messaged. Each send handles up to 200 customers; for a bigger audience
   the status shows PARTIAL: press Send again for the next batch. Customers already messaged (or rejected,
   e.g. number not on WhatsApp) are never retried or messaged twice. Sends are audit-logged.

**Opt-out.** Customers can untick the preference in their profile, or reply **STOP** (also UNSUBSCRIBE,
CANCEL, OPT OUT): the webhook switches their marketing preference off. Set it up once per environment in
Meta → WhatsApp → Configuration:

- Callback URL: `https://api.<domain>/public/webhooks/whatsapp`
- Verify token: the `verifyToken` value in the secret
- Subscribe to the **messages** field
- Add the Meta **app secret** to the secret as `appSecret` (used to check each call's signature)

```
{"whatsapp": {"accessToken": "…", "phoneNumberId": "…", "appSecret": "…", "verifyToken": "<random string you choose>"}}
```

Terraform seeds all four keys as PLACEHOLDER only when the secret is first created; for an environment
that already has the secret, include all four keys in your next `put-secret-value`.

Known limits: sending is synchronous (batches of 200, five at a time); finding who sent a STOP scans all
customers because there is no phone index (fine at current scale, add a lookup item later).

## Not built yet

- Delivery/read receipts and per-recipient status in the admin page.
- Scheduling a campaign for later, and A/B variants.
- Replying to customers' non-STOP messages (they are ignored; support stays on the existing WhatsApp button).
