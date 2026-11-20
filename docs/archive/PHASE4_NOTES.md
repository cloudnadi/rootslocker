# Phase 4: navigation, currency and trust

What changed and what still needs a decision from the business.

## Items to confirm before launch

| Item | Where | Current behaviour |
| --- | --- | --- |
| Typical turnaround for Personal Shopper | `frontend/src/components/site/PersonalShopperContent.tsx` (`TURNAROUND_DAYS`) | `null`, so the page says timing is confirmed on the quotation. Set `{ min, max }` business days to show it. |
| Indian stores that work well | `site.shopper.stores` in `i18n/site-en.ts` | Generic list (Amazon.in, Flipkart, Myntra, Nykaa, Ajio, Tata CLiQ, brand sites). Edit to the stores you have used. |
| Hub photos | `components/site/AboutContent.tsx` (`HUB_PHOTO_SLOTS`) | Three "photo coming soon" placeholders on /about/. |
| Social links | env `NEXT_PUBLIC_SOCIAL_INSTAGRAM`, `_FACEBOOK`, `_YOUTUBE`, `_LINKEDIN` | A link shows only when its URL is set. None are set. |
| Payment provider line | env `NEXT_PUBLIC_PAYMENT_PROVIDER` | Defaults to Razorpay (the integrated provider, see `docs/payments.md`). Accepted methods text: cards, UPI, net banking, wallets. |
| Registered address | Admin → Configuration → business | Shown on /about/ and in the footer only once set; the default "ADDRESS TO BE CONFIGURED" is never shown publicly. |
| Testimonials | `components/marketing/Testimonials.tsx` | Component is ready and renders nothing without items. No reviews were invented. |

## Behaviour notes

- **Currency switcher** (INR, JPY, USD, GBP, EUR, AUD, CAD, AED): saved choice, then the signed-in customer's preferred currency, then the browser locale, then INR. Stored in `localStorage` key `rl.currency`. Converted amounts are labelled "approx., rate as of <date>" using the rates the quotations use (`exchangeRatesUpdatedAt` is now in `GET /public/config`). EUR joins the daily rate update (the SGD rate is untouched).
- **Hampers link** is hidden only when the build-time catalogue has no hampers *and* the gifting service is `DISABLED` in admin.
- **WhatsApp button** uses the number from the admin Can-I-Ship settings. It is hidden on /account/payments, /account/quotations/view, /account/shipments/new, /account/gifts/new, /admin and the auth pages.
- **Signed-in redirect** from /login/ and /register/ runs once when the page opens (so registering or signing in is never interrupted).
- The audit's note that the public header ignores the session was fixed in Phase 3; the header now also shows the locker ID.
