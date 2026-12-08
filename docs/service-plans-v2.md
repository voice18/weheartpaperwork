# Service plans v2 — release contract

This replaces the current per-area/per-unit managed pricing only after the new flows pass staging. Existing paid subscriptions and accepted quotes keep their original terms until each customer accepts a new written quote. Production remains on the existing model until a separate release.

## Customer choices

| Active drivers | Free self-managed | Assisted Tracking, app included | Managed, app included |
| --- | ---: | ---: | ---: |
| 0–1 | $0/month | $19/month | $48/month |
| 2–3 | $0/month | $29/month | $69/month |
| 4–6 | $0/month | $49/month | $99/month |
| 7–10 | $0/month | $69/month | $130/month |
| 11+ | $0/month | Written quote | Written quote |

The number of active drivers determines the standard paid tier. Active trucks and trailers are included without per-unit charges. The owner can enter a custom monthly rate in a written quote. The initial accepted quote discloses that a move between standard driver bands changes the next monthly bill automatically, without a midcycle charge, and sends a customer notice. A move above ten drivers holds the existing price and flags a custom review.

Free tracking has no driver, truck, or trailer cap in this release. Any future Free usage limit or large-account price requires a separate decision, implementation, and customer notice. Do not introduce a $30 charge above ten drivers during this launch.
Custom monthly rates, including a friend or pilot account, stay fixed when the roster changes. The owner receives a review task; the rate changes only through a newly accepted written quote.

One account setup is $99: optional on Free, required before Assisted or Managed starts. It is charged at most once per company across plan changes. A waived setup is recorded explicitly and is not charged later. DQ-file preparation is a separate $99 per file, only when selected and shown in the written quote. No filing or third-party fee is included. The first checkout shows setup, DQ work, and the first month separately, then the exact recurring amount.

Free customers maintain all dates, records, and completion history. Assisted customers do the same; We Heart Paperwork monitors the dates they entered, sends service-related instructions and follow-up using the customer's permitted contact method, and logs the contact. Managed includes setup and maintenance of verified tracking dates, record updates from customer-provided evidence, and follow-up on open items. In every plan the carrier performs filings, inspections, outside orders, and pays third parties.

## Payment and access rules

1. A new Free account reaches the dashboard without a card. Optional setup is a one-time checkout and does not start a subscription.
2. A new Assisted or Managed customer sees the exact tier, $99 setup, optional DQ work, and one checkout. Billing begins after payment; service is visibly in setup until the owner activates it.
3. Free-to-paid upgrade charges setup only if it was never paid or waived. To switch Assisted and Managed, end the current plan at its paid-through date, then accept a fresh quote for the other plan. Free app access and records continue throughout; account setup is not charged again.
4. Driver additions or removals within a band do not alter the price. Crossing a standard band changes the next billing amount after the customer accepted that rule in the original quote. The customer receives an email notice. More than ten drivers requires custom review.
5. Customers can schedule Assisted or Managed to end at the paid-through date. In the owner plan list, an owner can schedule the same end or end paid help immediately after confirming the exact account. Immediate end does not automatically refund a payment. Both actions keep the Free app, records, and reminders; account deletion is separate. The owner list retains ended plans for review.
6. Paid plan access is based on verified Stripe state. A stale quote, stale roster, missing setup ledger, or Stripe mismatch stops activation and shows an actionable error.
7. Legacy app and managed subscriptions are not modified by the v2 rollout. Each migration is reviewed against Stripe and the customer sees one exact replacement quote before any old charge is ended.

## Release gates

- New Free web and mobile access, including reminders, without a card.
- Optional Free setup: one-time payment, owner task, no duplicate on upgrade.
- Assisted and Managed new signup: quote, one Sandbox checkout, webhook, owner setup, customer status, cancellation to Free.
- Existing Free-to-paid upgrade, paid-to-Free cancellation, and Assisted/Managed switches at the paid-through date, including custom rates and 0, 1, 2, 3, 4, 6, 7, 10, and 11 driver boundaries.
- Payment failure, canceled checkout, retry, duplicate webhook, and canceled service leave records and the Free app intact.
- Owner Assisted queue permits communication logging; it cannot mark a requirement complete or change a verified date on the customer's behalf. Managed owner and customer views share the same deadline and history calculations.
- Prior public iOS and Android builds continue to recognize existing paid accounts until compatible mobile updates are available.

## Production cutover

Production V2 is off by default in both the website build and Cloud Functions. The staging project stays enabled. Keep the two switches together:

1. Review the entire branch diff, especially legacy app billing, service-plan webhook routing, Firestore rules, and owner permissions. Preserve existing customers' current subscriptions and accepted quotes.
2. Build and submit compatible iOS and Android apps with `EXPO_PUBLIC_SERVICE_PLANS_V2_ENABLED=true` (the production EAS profile contains this flag). Confirm the public builds recognize `billing.status = free` and show existing paid accounts correctly. Wait until both stores make those builds available before opening Free signup on the website.
3. Confirm the production Firebase project uses the **live** Stripe secret and webhook endpoint. Check that the email extension can deliver owner requests and billing notices. Never copy Sandbox secret values into production.
4. After release approval, set `SERVICE_PLANS_V2_ENABLED=true` in the production Functions environment and deploy Functions and Firestore rules. Confirm the new callable functions are available and the live webhook remains healthy. This flag is intentionally absent from the repository so an ordinary staging or code deploy cannot turn on production V2.
5. Build and deploy the production website with `npm run deploy:production:web:v2`. The ordinary `deploy:production:web` command builds the older flow and is retained for rollback; do not use it for this cutover. Check public pricing and one Free signup before taking a live payment.
6. Use one controlled live account to check a $99 one-time setup or paid plan checkout, exact amount, return page, webhook, owner setup job, customer status, and managed-only cancellation. The account holder performs the actual checkout and cancellation. Confirm that the Free dashboard and records remain after paid help ends.
7. Monitor failed checkouts, webhook errors, tier-change notices, owner jobs, and reminder delivery during the initial release. Roll back the website entry flow if a payment or access mismatch appears; reconcile any completed live Stripe payment before retrying a customer flow.

Store review matters: the mobile apps show tracking and status but do not offer paid checkout inside the app. Confirm the final app metadata and links against the current Apple and Google Play payment rules before submission.
