# Manual launch checks

Things automation cannot cover. Run them on **staging** with a test account and the payment provider's test mode and test cards only. Never use real payments or customer data.

Tester: ____________  Date: ____________  Build / commit: ____________

Mark each box **Pass** or **Fail**. Note the evidence (screenshot, email, ticket) for any failure.

| # | Check | How | Pass | Fail | Notes |
|---|-------|-----|:----:|:----:|-------|
| M1 | Real verification email arrives (launch-critical) | Register with a mailbox you control. The email arrives within 2 minutes, is not in spam, the link or code works, and the locker address appears afterwards. | ☐ | ☐ | |
| M2 | Password reset email (launch-critical) | Use "Forgot password". The email arrives, the link works, you can sign in with the new password, and the old password stops working. | ☐ | ☐ | |
| M3 | Sign-in errors are clear | Try a wrong password, an unknown email, an unverified account and a wrong code. Each shows a plain message that names the next step and does not reveal whether an email is registered. | ☐ | ☐ | |
| M4 | Contact, quote and shopping forms reach the team inbox (launch-critical) | Submit the Contact form, a "Request a Confirmed Quote", and a Personal Shopper request (also as a signed-out visitor). Each lands in the team inbox with the details entered, and the customer gets an acknowledgement. | ☐ | ☐ | |
| M5 | WhatsApp link opens with the prefilled message | Tap the floating WhatsApp button and a "Ask us on WhatsApp" link (for example on an eligibility result) on a phone with WhatsApp. The chat opens to the right number with the prefilled text. Repeat on desktop (WhatsApp Web). | ☐ | ☐ | |
| M6 | Receipts and GST invoice PDFs open | Download a payment receipt and a GST invoice. Each opens in a phone PDF viewer and on desktop, and shows the logo, the GST number, the correct amounts and the customer's name. | ☐ | ☐ | |
| M7 | Test-mode payment on staging (launch-critical) | Pay a shipment quotation with a Razorpay test card. Payment succeeds, the status becomes Paid everywhere, and a receipt is issued. Also try a failed card and a closed checkout. | ☐ | ☐ | |
| M8 | Emails render on mobile | Open a verification, quotation and payment email in Gmail and Apple Mail on a phone. Nothing is cut off, buttons are tappable and the images load. | ☐ | ☐ | |
| M9 | Status emails and reminders | Move a test shipment through its statuses. Each customer email says the same status the app shows (the dashboard now says "Paid", as the shipment does), and the storage reminder arrives. | ☐ | ☐ | |
| M10 | Japanese customer payment path | As a customer in Japan, request a quotation and pay. The JPY and manual payment instructions are clear and the team can record the payment. | ☐ | ☐ | |
| M11 | Real-device pass | On an actual phone (iOS Safari and Android Chrome), walk through scenarios A, B, D and E. Tap targets work, the keyboard does not hide fields, and the bottom navigation stays usable. | ☐ | ☐ | |

**Sign-off:** all launch-critical checks (M1, M2, M4, M7) passed? ☐ Yes ☐ No  Name: ____________
