# Phase 1 link check

Every link in the main content and footer of Home, Plans & Pricing, Personal Shopper, India Locker and Gift Hampers was clicked in a real browser against the production static export (`npm run build:e2e`), at **1324 px** and **390 px** wide. A link passes only if the browser ends on the URL it points to (account links must end on `/login/`, because the visitor is signed out) and the page has a heading that is not a 404. Source: `tests/e2e/phase1-links.spec.ts`, test group "click every CTA".

Both widths gave identical landings; the table below is the result at each.


## /

| Link text | Points to | Landed on | Page heading |
|---|---|---|---|
| Get a Shipping Quote | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| Create your free locker | `/register/` | `/register/` | Create your RootsLocker account |
| Explore Plans & Pricing | `/plans-pricing/` | `/plans-pricing/` | Simple services. Transparent pricing. |
| Estimate your shipping cost | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| Get started → | `/personal-shopper/` | `/personal-shopper/` | Personal Shopper |
| Get started → | `/india-locker/` | `/india-locker/` | Your personal India locker |
| Get started → | `/india-locker/#consolidation` | `/india-locker/#consolidation` | Your personal India locker |
| Request a quote → | `/contact/?topic=sourcing` | `/contact/?topic=sourcing` | Contact us |
| Request a quote → | `/gift-hampers/` | `/gift-hampers/` | Gift Hampers — delivered in India or shipped abroad |
| Check shipping to Japan | `/shipping-calculator/?country=JP` | `/shipping-calculator/?country=JP` | Estimate your shipping cost from India. |
| Check shipping to United States | `/shipping-calculator/?country=US` | `/shipping-calculator/?country=US` | Estimate your shipping cost from India. |
| Check shipping to United Kingdom | `/shipping-calculator/?country=GB` | `/shipping-calculator/?country=GB` | Estimate your shipping cost from India. |
| Check shipping to Canada | `/shipping-calculator/?country=CA` | `/shipping-calculator/?country=CA` | Estimate your shipping cost from India. |
| Check shipping to Australia | `/shipping-calculator/?country=AU` | `/shipping-calculator/?country=AU` | Estimate your shipping cost from India. |
| Check shipping to United Arab Emirates | `/shipping-calculator/?country=AE` | `/shipping-calculator/?country=AE` | Estimate your shipping cost from India. |
| Check shipping to Europe | `/shipping-calculator/?region=eu` | `/shipping-calculator/?region=eu` | Estimate your shipping cost from India. |
| Get My Shipping Quote | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| View Plans & Pricing | `/plans-pricing/` | `/plans-pricing/` | Simple services. Transparent pricing. |

## /plans-pricing/

| Link text | Points to | Landed on | Page heading |
|---|---|---|---|
| Calculate Shipping | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| Get my free India address | `/register/` | `/register/` | Create your RootsLocker account |
| Start a shopping request | `/personal-shopper/` | `/personal-shopper/` | Personal Shopper |
| Send a sourcing request | `/contact/?topic=sourcing` | `/contact/?topic=sourcing` | Contact us |
| Request a quote for Premium packaging or gift preparation | `/contact/?topic=gift-hampers` | `/contact/?topic=gift-hampers` | Contact us |
| Request a quote for Additional storage | `/contact/?topic=storage` | `/contact/?topic=storage` | Contact us |
| Request a quote for Special repacking | `/contact/?topic=repacking` | `/contact/?topic=repacking` | Contact us |
| Request a quote for Insurance | `/contact/?topic=insurance` | `/contact/?topic=insurance` | Contact us |
| Request a quote for Urgent sourcing or unusual local collection | `/contact/?topic=sourcing` | `/contact/?topic=sourcing` | Contact us |
| Request a quote | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| Use the Shipping Calculator | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| Get My Shipping Quote | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |

## /personal-shopper/

| Link text | Points to | Landed on | Page heading |
|---|---|---|---|
| Request a Purchase | `/account/shopping-requests/new/` | `/login/?next=%2Faccount%2Fshopping-requests%2Fnew%2F` | Welcome back |
| Create your free locker | `/register/` | `/register/` | Create your RootsLocker account |

## /india-locker/

| Link text | Points to | Landed on | Page heading |
|---|---|---|---|
| Estimate your shipping cost | `/shipping-calculator/` | `/shipping-calculator/` | Estimate your shipping cost from India. |
| Get My Locker Address | `/register/` | `/register/` | Create your RootsLocker account |
| Create your free locker | `/register/` | `/register/` | Create your RootsLocker account |

## /gift-hampers/

| Link text | Points to | Landed on | Page heading |
|---|---|---|---|
| Send as a gift | `/account/gifts/new/` | `/login/?next=%2Faccount%2Fgifts%2Fnew%2F` | Welcome back |
| Onam Celebration Hamper (SAMPLE) | `/shop/onam-sadya-hamper/` | `/shop/onam-sadya-hamper/` | Onam Celebration Hamper (SAMPLE) |
| Send as a gift | `/account/gifts/new/?product=01M66XZPE876J29F1B7V9V7KVN` | `/login/?next=%2Faccount%2Fgifts%2Fnew%2F` | Welcome back |
| Shubh Deepavali Gift Hamper (SAMPLE) | `/shop/shubh-deepavali-hamper/` | `/shop/shubh-deepavali-hamper/` | Shubh Deepavali Gift Hamper (SAMPLE) |
| Send as a gift | `/account/gifts/new/?product=01M66XZPE81JDBBPATX9EW6X2F` | `/login/?next=%2Faccount%2Fgifts%2Fnew%2F` | Welcome back |
| Create your free locker | `/register/` | `/register/` | Create your RootsLocker account |

## Footer (same on every page; clicked on all five)

| Link text | Points to | Landed on |
|---|---|---|
| Contact us | `/contact/` | `/contact/` |
| Home | `/` | `/` |
| Plans & Pricing | `/plans-pricing/` | `/plans-pricing/` |
| Shipping Calculator | `/shipping-calculator/` | `/shipping-calculator/` |
| Can I Ship This? | `/can-i-ship-this/` | `/can-i-ship-this/` |
| How It Works | `/#how-it-works` | `/#how-it-works` |
| Shipping Policy | `/legal/shipping-policy/` | `/legal/shipping-policy/` |
| Privacy Policy | `/legal/privacy/` | `/legal/privacy/` |
| Terms & Conditions | `/legal/terms/` | `/legal/terms/` |
| Restricted Products | `/legal/restricted-products/` | `/legal/restricted-products/` |
| Customs & Duties | `/legal/customs-duties/` | `/legal/customs-duties/` |
| Refund Policy | `/legal/refund-policy/` | `/legal/refund-policy/` |
| Personal Shopper | `/personal-shopper/` | `/personal-shopper/` |
| My Locker | `/india-locker/` | `/india-locker/` |
| Gift Hampers | `/gift-hampers/` | `/gift-hampers/` |
| FAQ | `/faq/` | `/faq/` |

Landings identical at 390 px and 1324 px: **yes**.
