# Handling customers' privacy requests (design proposal)

Customers can ask to see, correct or delete their personal data (under India's DPDP Act, the GDPR for EU customers, and similar laws, and as a SOC 2 privacy expectation). **Today the platform has no way to export or delete a customer's data**; correction is possible through the account pages. This page records what personal data exists and proposes how to handle export and deletion. It is a proposal: the retention periods in particular need confirmation from legal or accounting counsel before any deletion feature is built.

## Where personal data lives

| Data | Store | Notes |
| --- | --- | --- |
| Sign-in identity (e-mail, password hash, MFA) | Cognito customer pool | Not in DynamoDB. Deleted with `admin-delete-user`. |
| Profile (name, phone, country, currency, language, notification preferences), addresses | DynamoDB `UserProfile`, `Address` | |
| Government-ID documents (profile verification) | DynamoDB `IdentityVerification` (masked number only); files in S3 under `customers/identity/<userId>/` | Files kept only while awaiting review; deleted once approved, rejected or withdrawn (old versions expire after 1 day). The masked record stays. Include in export and deletion. |
| Locker items and photos | DynamoDB `LockerItem`; photos in the S3 uploads bucket (versioned) | Photos can show people and addresses on parcels. |
| Shopping requests, reference images, quotations, orders | DynamoDB; images in S3 | |
| Shipments, tracking events, recipients (name, address, phone) | DynamoDB | Includes third-party personal data (recipients). |
| Gift orders and recipients | DynamoDB `GiftOrder` | Third-party personal data. |
| Payments, refunds, invoices | DynamoDB | Financial records that law may require keeping. |
| Support tickets and messages, notifications, staff notes about a customer | DynamoDB | |
| Public enquiries (contact, quote requests, guest shopping requests) | DynamoDB / e-mail | Not tied to an account. |
| Audit log entries about the customer | DynamoDB `AUDIT#`, indexed by `OWNER#<userId>` | No expiry set today. |
| "Can I ship this?" search log | DynamoDB | Product text is anonymised before storage. |
| Logs | CloudWatch, S3 | Redacted; retained 30 to 365 days depending on the log. |
| Backups | DynamoDB point-in-time recovery (35 days), S3 noncurrent versions (90 days) | Deleted data remains in these until they age out. |

## Proposal

**Requests.** A signed-in customer submits a request from their account (`POST /me/privacy-requests`, type `EXPORT` or `DELETE`). The request is stored, appears in an admin queue, and creates an audit entry. Requests from people without an account go through support, with identity checked by replying to the e-mail on file. Target response: within 30 days, and record the date handled.

**Export.** A machine-readable bundle (JSON, plus the customer's own uploaded photos by pre-signed link) of everything in the table above that belongs to the customer, assembled by an admin-triggered job and delivered through a short-lived download link in the account. Staff-only notes are excluded or reviewed first.

**Deletion.** Do not hard-delete rows that law requires keeping. Instead:

1. Close the account and block sign-in (`UserStatus`).
2. Delete the Cognito user.
3. Delete or anonymise personal fields in the profile, addresses, support messages, notification data and uploads (including S3 versions).
4. Keep, for the required period, the financial records (invoices, payments, refunds) and what they reference, with the customer's identity reduced to what the record legally needs.
5. Refuse or defer deletion while a shipment, payment or dispute is open, and tell the customer why.
6. Write an audit entry that records that the request was handled, without the deleted data.
7. State in the reply that backups age out (up to 35 days for the database, 90 days for old upload versions).

## Decisions needed before building

- [ ] **Retention periods** for invoices, payments and shipping and customs records (for example Indian GST and accounting rules, customs rules). Confirm with counsel; this fixes what step 4 keeps and for how long.
- [ ] **Who is the controller and who responds**: the named person or mailbox, and the turnaround promised on the privacy page.
- [ ] **Third parties** (recipients, gift recipients) and how their requests are handled.
- [ ] **Audit-log retention**: audit entries currently never expire. Decide a period, then add a TTL.
- [ ] **Enquiry data** with no account: retention period and a deletion routine.
- [ ] **Whether to build self-service now** or handle the first requests manually through support using the table above.

## Interim, until built

Handle any request by hand: find the customer by e-mail in the admin portal, collect the records listed above, and record in the audit log (or the support ticket) that it was handled and when. Put the privacy contact on the privacy page.
