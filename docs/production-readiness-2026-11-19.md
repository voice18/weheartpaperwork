# Production readiness — November 19, 2026

## Release scope

Launch Free tracking with no card or usage cap, optional $99 one-time setup, Assisted Tracking, and Managed Support. Existing paid accounts keep their current billing terms until an individually accepted replacement quote. Equipment does not change the new plan price. The published driver tiers and service boundaries are in `service-plans-v2.md`.

## Checked in this candidate

- Website and Functions TypeScript checks pass. All 96 Functions tests pass, including the Free access gate, quoted driver bands, billing access, Form 2290, and shared dates.
- The production V2 website export passes the SEO validator for 53 indexed pages. Pricing, canonical URL, and social metadata match the new plans.
- Mobile configuration validates. Version 1.0.3 builds finished for iOS (build 20) and Android (build 22). Android was submitted successfully to Google Play internal testing. Apple's TestFlight submission was rejected because the Apple Account Holder must accept a required Apple agreement; the same iOS build can be retried after that agreement is complete. Neither app was submitted for public release.
- The website and Functions each require an explicit production V2 switch. Staging remains enabled. Production checkout refuses a test Stripe key or test Checkout session; staging refuses live ones.
- Mobile Settings retains the current paid-plan status and cancellation action without an in-app paid-plan selection link.
- The ordinary production website build stays on the old signup flow; the explicit V2 build command is `npm run build:web:v2`.

## Still required before public signup changes

1. Review this branch. The local release commit must be pushed from the user's normal PowerShell because this environment's Git credential helper could not authenticate. Complete Apple's required agreement, retry iOS TestFlight submission, and test both store builds. Release the compatible iOS and Android builds publicly only after review. Confirm Free customers can sign in on the publicly available versions, and existing paying customers still see their records and billing status.
2. Confirm production Stripe live secret, webhook, and owner email delivery. Firebase production CLI credentials need renewal before any deployment.
3. Approve the controlled production cutover in `service-plans-v2.md`: deploy Functions and rules with the production V2 flag, then deploy the explicit V2 website build.
4. Check one new Free signup, then have the account holder perform one small live checkout. Verify the amount, payment return, webhook, owner setup task, customer status, and cancellation. Reconcile the exact Stripe payment if any step fails.

No Free usage cap or automatic charge for large Free accounts is part of this release.
