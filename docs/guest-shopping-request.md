# Personal Shopper request without an account

`/personal-shopper/request/` lets a signed-out visitor fill in the whole request (items, links, quantity, budget, photos) before they have an account. Signed-in customers can use the same page and send straight away; the account form at `/account/shopping-requests/new/` is unchanged and still has the "Can I ship this?" check per item.

## How it works

1. **Draft.** Everything typed is saved in the browser (`localStorage`, key `rl.guestRequest.v1`) a moment after each change and when the page is hidden. Photos are files, which `localStorage` cannot hold, so they wait in IndexedDB (`rootslocker-drafts`); if IndexedDB is blocked they last for the page view only, and the page says if the draft itself cannot be saved. A blank form saves nothing. The draft is deleted when the request is sent, or with "Start again".
2. **Account step.** On "Continue" the items are checked (our own messages under the fields), then one step asks for name, email, country and password (live password checklist, terms). The account is created with the same sign-up as `/register/`, which e-mails a verification code.
3. **Verify.** The visitor types the code. The app signs them in, creates the customer profile (and locker), uploads the photos, creates the request and opens it (`/account/shopping-requests/view/?id=…&created=1`). Only then is the draft cleared.
4. **Leaving halfway.** The draft and the sign-up details (never the password) stay on the device. Coming back shows the verification step again, asking for the code and the password. An email that already has an account goes to the same verification step as a new one (the page never says an account exists, see [BUG-014](bugfixes/BUG-014.md)); that step links to sign-in with `?next=/personal-shopper/request/` and to password reset, and once signed in the draft is sent directly.
5. **Not-shippable items.** The server checks every item when the request is created. If something cannot be shipped to the customer's country the page shows a confirmation (the account already exists by then) and the request is sent once they agree.

## Code

- `frontend/src/lib/guest-request.ts`: draft model, storage, validation, request body.
- `frontend/src/lib/draft-blobs.ts`: IndexedDB store for the photos (with a memory fallback).
- `frontend/src/lib/guest-request-flow.ts`: sign-up, verification, profile, upload, request, with injected dependencies so it is testable.
- `frontend/src/components/marketing/GuestRequestForm.tsx`: the page.
- Tests: `frontend/src/lib/__tests__/guest-request.test.ts` (draft persistence, validation, account + request creation order and failures) and `tests/e2e/guest-request.spec.ts` (browser).

No backend change was needed: the request is created through the existing authenticated API after the account is verified. Creating the account before verification, so the request could be stored server-side first, would need a new unauthenticated endpoint and spam protection; the draft stays on the device instead.
