# Owner and customer service workflow audit — 2026-12-21

Scope: one-time $99 setup, Assisted Tracking, Managed Support, and the shared Company, Driver, and Fleet records. This is a code and staging workflow audit, not a claim that every future payment or reminder has been observed in production.

| Path | Result | Evidence |
| --- | --- | --- |
| Owner enters a verified Fleet date for Assisted | Passed | Staging Truck 7 inspection saved, moved into the 30-day list, and appeared in owner history. The customer Fleet view reads the same vehicle field. |
| Owner logs Fleet follow-up | Passed | Staging DEMO 02 changed to follow-up due and recorded the note in history. |
| Owner marks an existing trailer permanent | Passed | Staging trailer registration countdown disappeared; annual inspection remained. |
| Owner switches permanent trailer to expiring | Passed | Staging demo switched to an expiring plate, an expiration was saved, then permanent was restored. On switching back to expiring, the old expiration was cleared and the item showed Missing date. Demo was returned to permanent. |
| Initial setup saves a permanent trailer | Code corrected; needs paid-flow observation | The owner quote form now carries the customer's permanent-plate answer, requires a verification source, and sends it with the verified unit. The one-time setup form has the same choice. The server stores the flag on the shared vehicle record. No new paid checkout was made for this audit. |
| Invalid intake calendar date | Passed in local tests | The field name is returned instead of a generic internal error. |
| Shared deadline calculations and billing rules | Passed in local tests | 113 function tests passed; website and function TypeScript checks passed. No Stripe charge or cancellation was made for this audit. |
| Owner “Need information” actions | Reviewed in code | Company dates have a verified-date action; fixed-calendar filing and BOC-3 have completion actions; Company applicability can be turned off and restored. Driver dates and DQ checks, Fleet dates and plate type, and truck Form 2290 reviews each have a corresponding owner control. These actions write the shared carrier records. |
| Custom Company item awaiting review | Corrected on staging | A recurring custom item or one without a valid fixed date no longer offers an acceptance button that will fail. The card tells the owner to request a fixed filing date from the customer, then refresh and review it. Eligible fixed dates retain the verified acceptance action. |

The permanent-trailer and related owner/setup corrections were published to production after staging verification and explicit approval. The owner date-save correction was published earlier. Billing behavior was not changed by this audit.

## Live release

After explicit approval, six owner and intake functions and the live website were published to production. Firebase reported successful updates for each function and a completed hosting release. Its later local update-check error did not change those release results.

- Existing trailer: the owner can verify a permanent plate, which removes the registration deadline from both views while inspection remains. Switching back to an expiring plate clears the old registration date and asks for the new one.
- New paid or one-time setup trailer: the verified permanent choice is retained when the owner creates the shared Fleet record. The owner must name the verification source.
- Custom item awaiting review: a recurring schedule or missing fixed due date shows the next customer follow-up instead of a button that cannot succeed.
- Customer overview: the Form 2290-only “Needs info” badge is removed; Form 2290 remains on each truck. The same app change was published to the iPhone and Android production update channel after staging device checks.

Verification: owner/customer permanent-to-expiring transition was observed in staging, the demo trailer was restored to permanent, website and function builds passed, TypeScript passed, and 113 service tests passed. The live website and signed-in owner queue loaded. The live owner's trailer registration item displayed both “Permanent plate — save without a date” and “Expiring plate — save expiration date,” with a required source note. No real customer registration was changed, and a fresh paid checkout through the new initial permanent-trailer form was not repeated for this audit.

Mobile follow-up: matching 1.0.3 staging builds were produced for iPhone and Android. On the iPhone, jab@jab.com's trailer 327 showed permanent registration and its August 4, 2027 inspection; the overview showed only the three deadline badges. The customer switched the trailer between permanent and expiring, observed the date reset, and verified that the owner and customer views followed each other. The Android trailer switch and countdown check also passed. The production 1.0.3 update group `4dfa24ea-6390-493e-b936-847740c11233` was then published for both platforms. A subsequent public-app cold start showed only the three deadline badges, confirming delivery on that device.

## Remaining design gap

The paid setup questionnaire can say a truck uses the Company's IRP renewal date. The current owner form copies that date into the truck once. The truck is not linked to later Company IRP date changes, so the two dates can drift. Decide whether trucks should be explicitly linked to Company IRP before treating that questionnaire answer as an ongoing shared deadline. Until then, the owner must review both Company IRP and each truck registration date after a renewal.

Owner completion history is also narrower than the customer Company screen. For MCS-150, IRP, insurance, drug consortium, and Portal access, the owner can save the next verified date (clearing the missing-date work item) but cannot record a completion through the same completion-history action the customer has. This does not leave a “Need information” item stuck, but it is a separate parity item before promising identical history behavior.
