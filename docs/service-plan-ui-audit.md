# Service plan flow audit — November 18, 2026

Staging preview: https://weheartpaperwork-staging--managed-service-preview-2026-5zmakyg9.web.app

## Routes and actions

| Screen | Action | Destination or result | Verification |
| --- | --- | --- | --- |
| Public pricing | Create account | Account creation | Clicked on staging |
| First account choice | Free app | Free dashboard without checkout | Customer confirmed fresh staging signup November 18 |
| First account choice | Free app + $99 setup help | One-time setup review, then Sandbox checkout | Customer confirmed fresh staging checkout and return November 18 |
| First account choice | Assisted or Managed | Written plan request | Code and prior staging tests |
| Plan request | Show written quote | Exact monthly and setup amounts | Code and prior staging tests |
| Quote | Accept; open secure checkout | Stripe Sandbox checkout | Prior staging tests; new driver-count calculation still needs a fresh-account check |
| Checkout return | Payment confirmation | Setup status with dashboard and Settings links | Code and prior staging tests; delayed-confirmation state needs a fresh checkout check |
| Optional Free setup | Buy setup | $99 Sandbox checkout, then confirmation that we will contact the customer to collect starting records | Customer confirmed staging checkout and return November 18 |
| Paid customer Settings | Payment methods and invoices | Stripe billing portal; return to Settings | Clicked on staging |
| Customer opens owner URL | Owner access check | Returns customer to their dashboard | Clicked on staging |
| Paid customer Settings | End paid help only | Paid period end; Free records remain | Prior staging test |
| Standard Assisted or Managed request | Customer submits driver list | Published tier quote appears automatically; owner reviews contact and roster | Code, build, and staging deployment; owner click-through pending |
| Request above ten drivers | Customer submits driver list | Customer cannot accept or pay until owner sets a custom price | Code, build, and staging deployment; owner click-through pending |
| Unpaid request | Owner declines with a reason | Open Sandbox checkout expires; no service starts; customer can submit corrected details | Code, build, and staging deployment; no real request declined in test |
| Earlier managed request | Owner opens older requests | Next action shown by status; unpaid quote can be closed and checkout expired | Code, build, and staging deployment; owner click-through pending |
| Owner request list | Open company work | That company's work detail | Code; direct link still needs owner click-through |
| Owner work | Verify date, complete, log, review unit | Shared customer record and audit history | Prior staging tests |
| Paid Free setup owner list | Open one-time setup workspace | Company, Driver, and Fleet records for that customer, labeled setup only | Built and deployed November 18; owner click-through pending |
| One-time setup workspace | Add a verified driver, truck, trailer, or starting date | Writes to the customer's free dashboard without creating recurring support | Customer confirmed a saved date and two drivers appear on the free dashboard November 18 |
| One-time setup workspace | Expand a record or save a verified date | Keeps the current scroll position in that customer's work area | Code check and web export passed; published to staging November 18; owner click-through pending |
| One-time setup workspace | Save a verified starting date | Date change appears under that item's Verified date history and in one-time setup activity; completion history remains for completed work | Built and deployed to staging November 18; owner click-through pending |
| One-time setup workspace | Verify DQ checklist status | Each confirmed document status saves to the customer's Driver view and setup activity; missing DQ document preparation remains separately priced | Built and deployed to staging November 18; owner click-through pending |
| Owner completion form | Clear the prefilled completion date while editing | Blank stays blank and cannot be submitted as a completion | TypeScript and staging export passed; published to staging November 18; owner click-through pending |
| Managed owner work item | Save a verified date or DQ check | The same item shows its recent record updates and the separate completion history | TypeScript and Functions builds passed; published to staging November 18; owner click-through pending |
| Driver DQ SPE/LCV controls | Choose Missing, On file, or Not applicable | One deliberate status write; no intermediate status writes while cycling. Shared customer Driver view covers Free/$99 setup, Assisted, and Managed; owner Managed and open $99 setup jobs require a source note. Assisted owner work remains guidance and follow-up. | TypeScript and web export passed; published to staging November 18; click-through pending |
| One-time setup workspace | Enter Company, Driver, or Fleet dates | Uses the customer format, MM-DD-YYYY, inserting hyphens as digits are entered | TypeScript and staging web export passed; visual click-through pending |
| Owner work lists | Review Company, Driver, and Fleet requirements | Same stable category and requirement order as the customer's dashboard; urgency remains visible in badges | Shared order and matching Driver/Fleet labels published to staging November 18; visual comparison pending |
| One-time setup owner list | Mark setup work complete with a work summary | Removes the open setup job and closes the temporary owner edit path | Code and access-boundary test; completion click-through pending |

## Automated checks

- Website TypeScript check and staging web export passed.
- Functions TypeScript build passed.
- All 78 function tests passed, including a stale driver-count check.
- `git diff --check` passed.
- The one-time setup access test passed: access ends after completion and is unavailable for an active paid plan or deleted account.
- The one-time setup preview deployed November 18; the `/owner-service-plans` page returned HTTP 200 with the new site bundle. Customer record save still needs a live staging click-through.

## Release gate

Production still uses the existing plans. The new plans are restricted to the staging project and Stripe Sandbox; a production payment and migration release is separate work. Before that release, click through the owner list's direct company link, the revised request decisions, and an existing Free customer's new-driver quote count. The customer confirmed both Free signup paths and the one-time setup checkout return on November 18. Earlier staging tests covered paid signup, owner activation, driver tier changes, shared dates, and paid-help cancellation. Verify live payment configuration and mobile release behavior separately before production deployment.

## November 18 browser cycle

| Scenario | Observed result |
| --- | --- |
| Assisted account adds a second driver | Customer Driver list showed the new active driver and explicitly marked it as awaiting owner review. Stripe Sandbox-backed Settings and the owner plan list both moved from $19 to $29 monthly for the next bill. |
| Owner reviews that driver | Owner work queue showed the pending driver and, after review, all five driver requirement rows appeared in Assisted work. |
| Assisted account removes the test driver | Only the original driver remained active. Settings returned to $19 monthly. |
| Owner clears the inactive driver | Initially blocked after paid help was scheduled to end. The staging-only rule now permits removal during the paid-through period. Retest removed the pending item and wrote an owner action-history entry without changing billing. |
| Assisted customer schedules end of paid help | Settings showed ending at period end on December 18, 2026. The Free dashboard and records remained accessible. |
| Assisted paid period is ended immediately for a controlled Sandbox switch test | Stripe Sandbox showed the exact assisted@assisted.com $19 subscription canceled. Staging Settings then showed Free self-managed tracking, and the existing Jack Peters driver remained on the dashboard. |
| Former Assisted customer requests Managed | The new written quote showed one existing driver, $48/month, $0 repeated setup, and $48 first payment. Sandbox checkout returned payment confirmed. Owner plans then showed paid setup at $48/month, and the owner started Managed coverage. The Managed work queue showed Jack Peters, Truck 7, 17 tracked requirements, and a recorded start event. Customer Settings confirmed Managed Support active at $48/month while the app remained free. |
| Customer 31–90 day overview | Previously showed zero while owner had three items. The shared urgency rule now returns the 31–90 day state; after staging deployment the customer overview showed all three. |
| Assisted Form 2290 owner work | Existing truck review was read-only; owner could log instructions or follow-up. An empty note was rejected without writing history. A misleading prompt to edit a hidden field was removed. |
| Managed Form 2290 owner work | Existing truck filing review, work note, save action, and per-item history were visible. No real filing record was changed during this audit. |
| One-time $99 setup | Earlier staging test confirmed verified owner dates and new drivers appeared in the Free customer dashboard. No open setup-only job remains for a fresh browser test in this cycle. |

The website TypeScript check, Functions build, and all 87 Functions tests passed. The new 31–90 day overview and plan-change instructions were published to the staging preview; production was not changed.

**Open release gates:** The controlled Assisted-to-Managed switch passed cancellation, retained Free access, a new quote without repeated setup, Sandbox checkout, owner activation, and customer Settings. Managed-to-Assisted switching, a setup-only Form 2290 browser check, and live payment/mobile release review remain before production.

The checkout button now shows “Opening secure checkout…” while it requests a Sandbox session. Website TypeScript and web export passed, and this feedback update was published to the staging preview on November 18. The Firebase CLI printed release complete; its subsequent update check failed locally and returned a nonzero process exit.

## November 19 reverse switch

- The customer canceled the exact `that@that.com` Managed subscription in Stripe Sandbox. The account retained Free app access and one driver.
- A new Assisted quote was $19/month with no repeated $99 setup charge. The customer completed the Sandbox checkout. Staging records confirm an active $19 Assisted subscription and a Free app account. Settings shows `that@that.com`, Free app included, and Assisted setup in progress at $19/month.
- The original, reused `/service-plan?checkout=success` URL sometimes opened the obsolete app-subscription page. A fresh return URL displayed the correct Assisted confirmation. Future Assisted, Managed, and one-time setup checkouts now use a unique return URL. The app also waits for a server billing snapshot before routing, and the old subscription sync cannot overwrite a chosen Free account.
- The return-path code, website TypeScript check, staging web export, Functions build, and the old-subscription regression test passed. Both the staging preview and the relevant staging Functions were updated. A future new checkout must confirm that its automatic return lands on the correct confirmation without manual navigation.
- On November 19, the full Functions suite passed (88/88). The already-paid `that@that.com` account was checked without a new payment: Firestore showed Free app access and an active $19 Assisted plan, and customer Settings showed the same. Its password is unavailable for more customer interaction, so the next return-path check will use a fresh account the owner can sign into.
