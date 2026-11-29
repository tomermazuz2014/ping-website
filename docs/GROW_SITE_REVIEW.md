# Grow website review — 29 November 2026

The owner approved the complete text and website publication on 29 November 2026. This release publishes that approved copy; it does not authorize Live payments or change the Production app/backend. Owner approval is not legal or Grow approval.

## Changes
- Replace the general-terms placeholder with a complete text for PING customers and businesses.
- Expand payment terms: provider identity, delivery at the booked time/location, price/deposit/balance, age 18+ for card purchases, active terms consent, provider-confirmed payment state, no stored-card authorization, liability and privacy.
- Add a dedicated cancellation page with phone, postal and email routes. The email button opens a draft; the customer must send it. No form pretends to submit a cancellation, and no server action or automatic email is added.
- Add cancellation to the homepage footer and support page. Preserve existing branding and privacy-policy content.
- Remove review-only draft labels and noindex after owner approval. Publish version 2026-11-29, with a fixed payment-document URL at /payment-terms/2026-11-29/. Keep this versioned copy unchanged when publishing future versions.

## Confirmed business details
- Operator and company number: פינג ניהול דיגיטלי בע״מ / 517290961, from the existing privacy policy. No independent registry verification was performed.
- Owner-confirmed address: דרך תקווה 15, קריית אונו.
- Owner-confirmed contact: קארין גרוס, 054-448-1323.
- Existing support mailbox preserved: tomermazuz2014@gmail.com.

## Source and requirement mapping
Grow's [official transition guide](https://developers.grow.business/reference/live-environment), read 29 November 2026, includes an active-site review, contact/address, a customer-details/payment step, active acceptance linked to the terms, and delivery, liability, age, cancellation and privacy information. The legacy Site_check URL was unavailable; the current official guide was available.

| Requirement | Implementation / boundary |
|---|---|
| Contact and address | Terms, payment terms, cancellation and support pages |
| Terms accessible from homepage | Footer links to terms, payment terms and cancellation |
| Delivery of service | Booking date/time/location and service-provider responsibility; no physical shipping |
| Age restriction | Card purchasers 18+; general minimum aligned with existing privacy policy |
| Liability and privacy | Explicit responsibilities and legal-rights preservation, plus existing privacy-policy link |
| Cancellation | Separate page with cancellation routes and statutory-rights summary |
| Checkout consent and customer details | Existing app flow; client source confirms the checkbox link uses PaymentTerms.termsUrl. This PR does not change or verify the deployed URL value or server terms version |
| Live approval | Not part of this PR; Grow must review the platform flow and supply the Live identifiers |

Consumer-rights drafting references:
- [Consumer Protection Authority — returns](https://www.gov.il/he/pages/returns)
- [Consumer Protection Authority — online buying and disclosure](https://www.gov.il/he/pages/cpfta_buying_online_safely_and_successfully)
- [Consumer Protection Authority — distance-selling cancellation brochure](https://www.gov.il/BlobFolder/generalpage/general_tuota/he/HB_Brushur_SITE.PDF)
- [Knesset — cancellation methods, Amendment 52](https://main.knesset.gov.il/Activity/Legislation/Laws/Pages/LawBill.aspx?lawitemid=2002974)

Official indexed excerpts were available for the consumer sources; direct retrieval of some government pages/PDFs was blocked. This draft preserves non-waivable rights and does not claim legal approval. The liability clause is qualified by law rather than promising an absolute waiver of all liability.

## Validation
- Parsed five HTML pages; checked relative targets and fragment IDs.
- Verified one h1 on document pages, unique IDs, RTL, approved contact details and removal of review-only markers.
- Confirmed no forms or scripts on legal pages and decoded the email draft subject/body.
- git diff --check passed.
- Website publication is explicitly approved. No new payment, email, app PR merge or Production payment change is included.
- A new visual browser/device check of these legal pages was not run.

## Release boundaries and remaining checks
1. Owner approval of this text and website publication was received on 29 November 2026. Legal/Grow approval is not claimed.
2. Confirm with Grow how its website criteria apply to PING's app-based platform flow; homepage examples are marketing demos, not a real merchant catalogue.
3. Staging currently advertises version 2026-11-25 on a separate historical Preview URL. Keep that old URL and existing order acceptance records intact. Align both the server acceptance value and the booking-preview configuration with 2026-11-29 and the new fixed document URL before the next Sandbox run. Do not silently reuse the old version for this text.
4. Verify the published website URLs and checkout terms link. Payment gates stay closed during this work.
5. Retain the completed Sandbox evidence and separately labelled return-page clip for Grow's review. Configure and verify Live callbacks only in an authorized Live phase.
