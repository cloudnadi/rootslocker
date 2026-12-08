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

## Not built yet

- **Promotions.** Meta requires a separate **Marketing** template per campaign and explicit opt-in;
  we already store `notificationPreferences.marketing`, but promotions should only go to customers
  with *both* `whatsapp` and `marketing` on. Needs an admin broadcast screen, an unsubscribe reply
  (STOP) webhook, and rate/quality-rating monitoring.
- **Delivery receipts and inbound replies** (Meta webhook → status per notification).
