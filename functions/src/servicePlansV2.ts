import * as admin from "firebase-admin";
import { randomUUID } from "node:crypto";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret } from "firebase-functions/params";
import Stripe from "stripe";
import { managedContact } from "./managedContact";
import { approvedCheckoutReturnBaseUrl } from "./checkoutReturnOrigin";
import { driverBand, quotedDriverCount, servicePrice, ServicePlan } from "./servicePlans";
import { managedIntake } from "./managedIntake";
import { managedRoster } from "./managedRoster";
import { freeSetupOpen } from "./freeSetupAccess";
import { servicePlansEnabled, stripeModeForProject } from "./servicePlanRelease";
import { setupPaymentFullyRefunded } from "./setupRefundDecision";

const stripeSecretKey = defineSecret("STRIPE_SECRET_KEY");
const db = () => admin.firestore();
function projectId(): string {
  return String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || admin.app().options.projectId || "");
}
function stagingOnly(): void {
  if (!servicePlansEnabled(projectId(), process.env.SERVICE_PLANS_V2_ENABLED))
    throw new HttpsError("failed-precondition", "The new service plans are not available yet.");
}
function testStripe(): Stripe {
  const key = stripeSecretKey.value();
  const expectedPrefix = stripeModeForProject(projectId()).secretPrefix;
  if (!key.startsWith(expectedPrefix))
    throw new HttpsError("failed-precondition", "Stripe payment mode does not match this site.");
  return new Stripe(key);
}
function uid(auth?: { uid: string }): string {
  if (!auth) throw new HttpsError("unauthenticated", "Sign in to continue.");
  return auth.uid;
}
function owner(auth?: { uid: string; token: Record<string, unknown> }): string {
  if (!auth) throw new HttpsError("unauthenticated", "Sign in to continue.");
  if (auth.token.ownerAdmin !== true)
    throw new HttpsError("permission-denied", "Owner access is required.");
  return auth.uid;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new HttpsError("invalid-argument", "Choose a valid company.");
  return value;
}
function paidSetup(value: FirebaseFirestore.DocumentData | undefined): boolean {
  return value?.status === "paid" || value?.status === "waived";
}
function stripeId(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string") return value.id;
  return null;
}

/** Verify the original Checkout charge before changing a customer's setup credit. */
export async function reconcileSetupRefundV2ForCarrier(stripe: Stripe, carrierId: string,
  expectedChargeId?: string): Promise<{ status: string; changed: boolean }> {
  const setupRef = db().collection("serviceSetupV2").doc(id(carrierId));
  const setup = await setupRef.get();
  const saved = setup.data();
  if (!saved || !["service_plan_v2", "free_setup_v2"].includes(saved.source) ||
      !["paid", "refunded"].includes(saved.status) || typeof saved.checkoutSessionId !== "string")
    return { status: "no_matching_setup_payment", changed: false };

  const session = await stripe.checkout.sessions.retrieve(saved.checkoutSessionId);
  if (session.metadata?.carrierId !== carrierId || session.metadata?.serviceKind !== saved.source ||
      session.payment_status !== "paid" ||
      session.livemode !== (stripeModeForProject(projectId()).secretPrefix === "sk_live_"))
    throw new Error("The original setup checkout does not match this account.");
  let paymentIntentId = stripeId(session.payment_intent);
  if (session.mode === "subscription") {
    const invoiceId = stripeId(session.invoice);
    if (!invoiceId) throw new Error("The original subscription invoice is unavailable.");
    const payments = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 100 });
    paymentIntentId = stripeId(payments.data.find(row => row.status === "paid" &&
      row.payment.type === "payment_intent")?.payment.payment_intent);
  }
  if (!paymentIntentId) throw new Error("The original setup payment is unavailable.");
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  const chargeId = stripeId(intent.latest_charge);
  if (!chargeId) throw new Error("The original setup charge is unavailable.");
  if (expectedChargeId && chargeId !== expectedChargeId)
    return { status: "different_payment", changed: false };
  const charge = await stripe.charges.retrieve(chargeId);
  const refunded = setupPaymentFullyRefunded({
    checkoutSessionId: session.id, recordedCheckoutSessionId: saved.checkoutSessionId,
    chargeId: charge.id, expectedChargeId, chargeAmount: charge.amount,
    refundedAmount: charge.amount_refunded, refunded: charge.refunded,
  });
  const nextStatus = refunded ? "refunded" : "paid";
  if (saved.status === nextStatus) return { status: nextStatus, changed: false };
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const managedBillingRef = db().collection("managedServiceBilling").doc(carrierId);
  const changed = await db().runTransaction(async tx => {
    const [currentSetup, billing] = await Promise.all([tx.get(setupRef), tx.get(billingRef)]);
    const current = currentSetup.data();
    if (current?.checkoutSessionId !== session.id || current?.source !== saved.source ||
        !["paid", "refunded"].includes(current?.status)) return false;
    if (current.status === nextStatus) return false;
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(setupRef, { status: nextStatus, refundedAt: refunded ? now : null,
      refundChargeId: refunded ? charge.id : null, refundCheckedAt: now });
    if (saved.source === "service_plan_v2" &&
        billing.data()?.stripeSubscriptionId === stripeId(session.subscription)) {
      tx.set(billingRef, { firstPaymentRefunded: refunded, updatedAt: now }, { merge: true });
      tx.set(managedBillingRef, { firstPaymentRefunded: refunded, updatedAt: now }, { merge: true });
    }
    return true;
  });
  return { status: nextStatus, changed };
}

/** Refund webhooks find the account from Stripe, then verify its exact original checkout. */
export async function reconcileSetupRefundV2FromCharge(stripe: Stripe, chargeId: string): Promise<void> {
  const charge = await stripe.charges.retrieve(chargeId);
  const paymentIntentId = stripeId(charge.payment_intent);
  if (!paymentIntentId) return;
  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 10 });
  for (const session of sessions.data) {
    if (session.metadata?.serviceKind === "free_setup_v2" && session.metadata.carrierId)
      await reconcileSetupRefundV2ForCarrier(stripe, session.metadata.carrierId, charge.id);
  }
  const invoicePayments = await stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId }, limit: 10 });
  for (const payment of invoicePayments.data) {
    const invoiceId = stripeId(payment.invoice);
    if (!invoiceId) continue;
    const invoice = await stripe.invoices.retrieve(invoiceId);
    const subscriptionId = stripeId(invoice.parent?.subscription_details?.subscription);
    if (!subscriptionId) continue;
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (subscription.metadata.serviceKind === "service_plan_v2" && subscription.metadata.carrierId)
      await reconcileSetupRefundV2ForCarrier(stripe, subscription.metadata.carrierId, charge.id);
  }
}

export const verifyRefundedSetupV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  owner(request.auth);
  return reconcileSetupRefundV2ForCarrier(testStripe(), id(request.data?.carrierId));
});
function plan(value: unknown): "assisted" | "managed" {
  if (value !== "assisted" && value !== "managed")
    throw new HttpsError("invalid-argument", "Choose Assisted or Managed.");
  return value;
}
function activeDriverCount(snapshot: FirebaseFirestore.QuerySnapshot): number {
  return snapshot.docs.filter(row => row.data().status !== "inactive").length;
}
function intakeLines(value: unknown, label: string, max: number): string[] {
  if (typeof value !== "string" || value.length > 12000)
    throw new HttpsError("invalid-argument", `Enter ${label} as one item per line.`);
  const lines = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > max || lines.some(line => line.length > 100 || /[\x00-\x1f\x7f]/.test(line)))
    throw new HttpsError("invalid-argument", `Review the ${label} list.`);
  return lines;
}
function publicQuote(row: Record<string, any>) {
  return { quoteId: row.quoteId, status: row.status, plan: row.plan,
    companyName: row.companyName || "Company",
    activeDrivers: row.activeDrivers, dqFiles: row.dqFiles || 0, price: row.price, scope: row.scope,
    preferredEmail: row.preferredEmail, preferredPhone: row.preferredPhone,
    intake: row.intake || { drivers: [], trucks: [], trailers: [] },
    intakeConfirmed: row.intakeConfirmed === true,
    textPermission: row.textPermission, expiresAtMillis: row.expiresAt?.toMillis?.() ?? null,
    acceptedAtMillis: row.acceptedAt?.toMillis?.() ?? null };
}

export const getServicePlanV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const [quote, billing, setup, drivers] = await Promise.all([
    db().collection("servicePlanQuotesV2").doc(carrierId).get(),
    db().collection("servicePlanBillingV2").doc(carrierId).get(),
    db().collection("serviceSetupV2").doc(carrierId).get(),
    db().collection("carriers").doc(carrierId).collection("drivers").get(),
  ]);
  return { quote: quote.exists ? publicQuote(quote.data()!) : null,
    billing: billing.exists ? billing.data() : null, setupPaid: paidSetup(setup.data()),
    setupRefunded: setup.data()?.status === "refunded",
    setupWorkStatus: setup.data()?.workStatus || null,
    existingDriverCount: activeDriverCount(drivers) };
});

export const requestServicePlanV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const chosenPlan = plan(request.data?.plan);
  const contact = managedContact(request.data ?? {});
  const rawCount = request.data?.expectedDrivers;
  if (!Number.isSafeInteger(rawCount) || rawCount < 0 || rawCount > 1000)
    throw new HttpsError("invalid-argument", "Enter the number of active drivers expected at setup.");
  const dqFiles = request.data?.dqFiles ?? 0;
  if (!Number.isSafeInteger(dqFiles) || dqFiles < 0 || dqFiles > 1000)
    throw new HttpsError("invalid-argument", "Enter a valid number of DQ files.");
  const intake = { drivers: intakeLines(request.data?.driverNames ?? "", "drivers", 100),
    trucks: intakeLines(request.data?.truckUnits ?? "", "trucks", 200),
    trailers: intakeLines(request.data?.trailerUnits ?? "", "trailers", 200) };
  const carrierRef = db().collection("carriers").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const driversRef = carrierRef.collection("drivers");
  const [carrier, drivers, setup] = await Promise.all([
    carrierRef.get(), driversRef.get(), setupRef.get(),
  ]);
  if (!carrier.exists || carrier.data()?.deletingAccount === true ||
      carrier.data()?.onboardingComplete !== true || carrier.data()?.billing?.status !== "free")
    throw new HttpsError("failed-precondition", "Start with your free company account before requesting help.");
  let count: number;
  try { count = quotedDriverCount(activeDriverCount(drivers), intake.drivers.length, rawCount); }
  catch (error) { throw new HttpsError("aborted", String(error)); }
  if (dqFiles > count)
    throw new HttpsError("invalid-argument", "DQ-file setup cannot exceed the quoted driver count.");
  let price = null;
  try { if (driverBand(count) !== "custom") price = servicePrice({ plan: chosenPlan, activeDrivers: count,
    setupAlreadyPaid: paidSetup(setup.data()), dqFiles }); }
  catch (error) { throw new HttpsError("invalid-argument", String(error)); }
  const quoteId = randomUUID();
  const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + 14 * 86400000);
  const scope = chosenPlan === "assisted"
    ? "We watch the dates you enter, alert you by service text when permitted or by phone, email instructions for the next step, and follow up. You maintain dates and records, complete the work, and confirm completion. Company, active drivers, trucks, and trailers are included. Your driver count sets your monthly tier; a tier change changes the next monthly bill, with no midcycle charge."
    : "We set up and maintain verified tracking dates from information you provide, organize the next steps, send instructions and follow-up, and update the shared dashboard. You provide accurate documents, complete or authorize filings and inspections, pay outside fees, and confirm completion. Company, active drivers, trucks, and trailers are included. Your driver count sets your monthly tier; a tier change changes the next monthly bill, with no midcycle charge.";
  await db().runTransaction(async tx => {
    const [latestCarrier, currentQuote, currentBilling, currentSetup] = await Promise.all([
      tx.get(carrierRef), tx.get(quoteRef), tx.get(billingRef), tx.get(setupRef),
    ]);
    if (latestCarrier.data()?.billing?.status !== "free" ||
        ["active", "trialing", "past_due"].includes(String(currentBilling.data()?.status)) ||
        ["accepted", "paid_setup", "active"].includes(String(currentQuote.data()?.status)))
      throw new HttpsError("failed-precondition", "A paid service or accepted quote is already in progress.");
    const currentPrice = driverBand(count) === "custom" ? null : servicePrice({ plan: chosenPlan, activeDrivers: count,
      setupAlreadyPaid: paidSetup(currentSetup.data()), dqFiles });
    if (currentPrice?.firstPaymentCents !== price?.firstPaymentCents)
      throw new HttpsError("aborted", "Setup status changed. Refresh the quote.");
    tx.set(quoteRef, { quoteId, carrierId,
      companyName: String(carrier.data()?.companyName || "Company"),
      plan: chosenPlan, activeDrivers: count, dqFiles, intake,
      price, scope, ...contact, status: price ? "quoted" : "needs_custom_price", expiresAt,
      createdAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.create(quoteRef.collection("events").doc(), { type: "quoted", quoteId,
      actor: carrierId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  await db().collection("mail").doc(`service_plan_v2_request_${quoteId}`).create({
    to: ["aaron@weheartpaperwork.com"], category: "service_plan_request",
    message: { subject: `New ${chosenPlan} request: ${String(carrier.data()?.companyName || "Company")}`,
      text: `A customer requested ${chosenPlan} help for ${count} active drivers${price ? "" : " and needs a custom monthly quote"}. Review the owner service-plan queue. Account: ${carrierId}` },
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { quote: publicQuote({ quoteId,
    companyName: String(carrier.data()?.companyName || "Company"),
    plan: chosenPlan, activeDrivers: count, dqFiles, intake,
    price, scope, ...contact, status: price ? "quoted" : "needs_custom_price", expiresAt }) };
});

export const setCustomServicePlanPriceV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const amount = request.data?.monthlyCents;
  if (!Number.isSafeInteger(amount) || amount < 100 || amount > 1000000)
    throw new HttpsError("invalid-argument", "Enter a valid monthly price in cents.");
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  return db().runTransaction(async tx => {
    const [quote, setup] = await Promise.all([tx.get(quoteRef), tx.get(setupRef)]);
    const row = quote.data();
    if (!row || !["quoted", "needs_custom_price"].includes(row.status) || row.expiresAt?.toMillis?.() <= Date.now())
      throw new HttpsError("failed-precondition", "Only an open quote can be revised.");
    const revised = servicePrice({ plan: row.plan as ServicePlan,
      activeDrivers: row.activeDrivers, setupAlreadyPaid: paidSetup(setup.data()),
      customMonthlyCents: amount, dqFiles: row.dqFiles || 0 });
    const quoteId = randomUUID();
    const scope = String(row.scope || "").replace(
      /Your driver count sets your monthly tier; a tier change changes the next monthly bill, with no midcycle charge\./,
      "This custom monthly rate stays fixed until we review and agree to a new written quote.");
    tx.update(quoteRef, { quoteId, price: revised, scope, status: "quoted", customApprovedBy: actor,
      updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.create(quoteRef.collection("events").doc(), { type: "custom_price_quoted",
      quoteId, monthlyCents: amount, actor,
      createdAt: admin.firestore.FieldValue.serverTimestamp() });
    return { quote: publicQuote({ ...row, quoteId, price: revised, scope, status: "quoted" }) };
  });
});

export const acceptServicePlanV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const quoteId = request.data?.quoteId;
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const driversRef = db().collection("carriers").doc(carrierId).collection("drivers");
  const [drivers, setup] = await Promise.all([driversRef.get(), setupRef.get()]);
  return db().runTransaction(async tx => {
    const quote = await tx.get(quoteRef);
    const row = quote.data();
    if (!row || row.quoteId !== quoteId || row.status !== "quoted" ||
        row.expiresAt?.toMillis?.() <= Date.now())
      throw new HttpsError("failed-precondition", "This quote changed or expired. Request a fresh quote.");
    if (activeDriverCount(drivers) > row.activeDrivers)
      throw new HttpsError("failed-precondition", "The driver list grew. Request a fresh quote.");
    const price = servicePrice({ plan: row.plan as ServicePlan,
      activeDrivers: row.activeDrivers, setupAlreadyPaid: paidSetup(setup.data()),
      customMonthlyCents: row.price.customRate ? row.price.monthlyCents : undefined,
      dqFiles: row.dqFiles || 0 });
    if (JSON.stringify(price) !== JSON.stringify(row.price))
      throw new HttpsError("failed-precondition", "The price changed. Request a fresh quote.");
    tx.update(quoteRef, { status: "accepted", acceptedAt: admin.firestore.FieldValue.serverTimestamp(),
      acceptedBy: carrierId });
    tx.create(quoteRef.collection("events").doc(), { type: "accepted", quoteId,
      actor: carrierId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    return { accepted: true };
  });
});

export const withdrawServicePlanV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const quote = await quoteRef.get();
  const row = quote.data();
  if (!row || !["needs_custom_price", "quoted", "accepted"].includes(row.status))
    throw new HttpsError("failed-precondition", "Only an unpaid quote can be changed.");
  if (typeof row.checkoutSessionId === "string") {
    const stripe = testStripe();
    const session = await stripe.checkout.sessions.retrieve(row.checkoutSessionId);
    if (session.status === "complete")
      throw new HttpsError("failed-precondition", "Payment is processing. Refresh your service status.");
    if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
  }
  await db().runTransaction(async tx => {
    const latest = await tx.get(quoteRef);
    if (latest.data()?.quoteId !== row.quoteId ||
        !["needs_custom_price", "quoted", "accepted"].includes(latest.data()?.status))
      throw new HttpsError("aborted", "The quote changed. Refresh the page.");
    tx.update(quoteRef, { status: "withdrawn", withdrawnAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.create(quoteRef.collection("events").doc(), { type: "withdrawn", quoteId: row.quoteId,
      actor: carrierId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { withdrawn: true };
});

export const declineServicePlanQuoteV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const reason = typeof request.data?.reason === "string" ? request.data.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500)
    throw new HttpsError("invalid-argument", "Add a short reason for declining this unpaid request.");
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const quote = await quoteRef.get();
  const row = quote.data();
  if (!row || !["needs_custom_price", "quoted", "accepted"].includes(row.status))
    throw new HttpsError("failed-precondition", "This request is no longer awaiting payment. Refresh plans.");
  if (typeof row.checkoutSessionId === "string") {
    const stripe = testStripe();
    const session = await stripe.checkout.sessions.retrieve(row.checkoutSessionId);
    if (session.status === "complete")
      throw new HttpsError("failed-precondition", "Payment completed. Refresh plans before changing this request.");
    if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
  }
  await db().runTransaction(async tx => {
    const latest = await tx.get(quoteRef);
    if (latest.data()?.quoteId !== row.quoteId ||
        !["needs_custom_price", "quoted", "accepted"].includes(latest.data()?.status))
      throw new HttpsError("aborted", "The request changed. Refresh plans.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(quoteRef, { status: "declined", declinedAt: now, declinedBy: actor,
      declineReason: reason, updatedAt: now });
    tx.create(quoteRef.collection("events").doc(), { type: "owner_declined", quoteId: row.quoteId,
      actor, reason, createdAt: now });
  });
  return { declined: true };
});

export const createServicePlanCheckoutV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const stripe = testStripe();
  const carrierRef = db().collection("carriers").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const freeSetupCheckoutRef = db().collection("serviceSetupCheckoutV2").doc(carrierId);
  const [carrier, quote, setup, billing, freeSetupCheckout, drivers] = await Promise.all([
    carrierRef.get(), quoteRef.get(), setupRef.get(), billingRef.get(), freeSetupCheckoutRef.get(),
    carrierRef.collection("drivers").get(),
  ]);
  const row = quote.data();
  if (!carrier.exists || carrier.data()?.billing?.status !== "free" ||
      !row || row.status !== "accepted" || row.acceptedBy !== carrierId ||
      row.expiresAt?.toMillis?.() <= Date.now() ||
      ["active", "trialing", "past_due"].includes(String(billing.data()?.status)))
    throw new HttpsError("failed-precondition", "An accepted, current quote and a free account are required.");
  if (activeDriverCount(drivers) > row.activeDrivers)
    throw new HttpsError("failed-precondition", "The driver list grew. Request a fresh quote.");
  if (freeSetupCheckout.data()?.status === "open" &&
      typeof freeSetupCheckout.data()?.sessionId === "string") {
    const optionalSetup = await stripe.checkout.sessions.retrieve(freeSetupCheckout.data()!.sessionId);
    if (optionalSetup.status === "complete")
      throw new HttpsError("failed-precondition", "Your optional setup payment is processing. Refresh before starting a paid plan.");
    if (optionalSetup.status === "open")
      await stripe.checkout.sessions.expire(optionalSetup.id);
    await freeSetupCheckoutRef.set({ status: "expired_for_plan",
      updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  }
  const price = servicePrice({ plan: row.plan as ServicePlan,
    activeDrivers: row.activeDrivers, setupAlreadyPaid: paidSetup(setup.data()),
    customMonthlyCents: row.price.customRate ? row.price.monthlyCents : undefined,
    dqFiles: row.dqFiles || 0 });
  if (JSON.stringify(price) !== JSON.stringify(row.price))
    throw new HttpsError("failed-precondition", "The setup or monthly price changed. Request a fresh quote.");
  const existingId = row.checkoutSessionId;
  let checkoutGeneration = Number(row.checkoutGeneration || 0);
  if (typeof existingId === "string") {
    const existing = await stripe.checkout.sessions.retrieve(existingId);
    if (existing.status === "open" && existing.url) return { url: existing.url };
    if (existing.status === "complete")
      throw new HttpsError("failed-precondition", "Payment is processing. Refresh the quote status.");
    checkoutGeneration += 1;
  }
  const base = approvedCheckoutReturnBaseUrl(request.data?.returnOrigin, projectId());
  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [{
    price_data: { currency: "usd", unit_amount: price.monthlyCents,
      recurring: { interval: "month" },
      product_data: { name: row.plan === "assisted" ? "Assisted Tracking" : "Managed Compliance",
        description: "Our support and tracking work. Outside records, exams, and filing fees may cost extra.",
        metadata: { serviceKind: "service_plan_v2", plan: row.plan } } }, quantity: 1,
  }];
  if (price.setupCents) lineItems.push({ price_data: { currency: "usd",
    unit_amount: price.setupCents, product_data: { name: "One-time account setup",
      metadata: { serviceKind: "service_plan_v2_setup" } } }, quantity: 1 });
  if (price.dqFileCents) lineItems.push({ price_data: { currency: "usd",
    unit_amount: 9900, product_data: { name: "Driver qualification file preparation",
      description: "Our preparation work only. Outside records and filing fees may cost extra.",
      metadata: { serviceKind: "dq_file_v2" } } },
    quantity: price.dqFileCents / 9900 });
  const returnToken = randomUUID();
  const session = await stripe.checkout.sessions.create({
    mode: "subscription", line_items: lineItems,
    customer_email: row.preferredEmail,
    client_reference_id: carrierId,
    metadata: { serviceKind: "service_plan_v2", carrierId, quoteId: row.quoteId },
    subscription_data: { metadata: { serviceKind: "service_plan_v2", carrierId,
      quoteId: row.quoteId, plan: row.plan } },
    success_url: `${base}/service-plan?checkout=success&return=${returnToken}`,
    cancel_url: `${base}/service-plan?checkout=cancel&return=${returnToken}`,
  }, { idempotencyKey: `service_plan_v2_checkout_${row.quoteId}_${checkoutGeneration}` });
  if (!session.url || !session.id.startsWith(stripeModeForProject(projectId()).sessionPrefix))
    throw new HttpsError("internal", "Checkout payment mode does not match this site.");
  try {
    await db().runTransaction(async tx => {
      const latest = await tx.get(quoteRef);
      if (latest.data()?.quoteId !== row.quoteId || latest.data()?.status !== "accepted")
        throw new HttpsError("aborted", "The quote changed while checkout opened.");
      tx.update(quoteRef, { checkoutSessionId: session.id, checkoutGeneration,
        checkoutOpenedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
  } catch (error) {
    await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
    throw error;
  }
  return { url: session.url };
});

export async function handleServicePlanV2Checkout(stripe: Stripe, session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.serviceKind !== "service_plan_v2") return;
  const carrierId = id(session.metadata.carrierId);
  const quoteId = session.metadata.quoteId;
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const quote = await quoteRef.get();
  const row = quote.data();
  if (!row || row.quoteId !== quoteId || row.checkoutSessionId !== session.id ||
      !["accepted", "paid_setup", "active"].includes(row.status) ||
      session.payment_status !== "paid" || typeof session.subscription !== "string" ||
      session.amount_total !== row.price.firstPaymentCents)
    throw new Error("Service-plan checkout differs from the accepted quote or is unpaid.");
  const subscription = await stripe.subscriptions.retrieve(session.subscription);
  const monthly = subscription.items.data.reduce((sum, item) =>
    sum + (item.price.unit_amount ?? 0) * (item.quantity ?? 1), 0);
  if (subscription.metadata.serviceKind !== "service_plan_v2" ||
      subscription.metadata.carrierId !== carrierId || subscription.metadata.quoteId !== quoteId ||
      !["active", "trialing"].includes(subscription.status) || monthly !== row.price.monthlyCents)
    throw new Error("Stripe subscription does not match the accepted service-plan price.");
  await db().runTransaction(async tx => {
    const [latest, setup, billing] = await Promise.all([
      tx.get(quoteRef), tx.get(setupRef), tx.get(billingRef),
    ]);
    if (latest.data()?.quoteId !== quoteId || latest.data()?.checkoutSessionId !== session.id)
      throw new Error("Service-plan quote changed during payment processing.");
    if (billing.data()?.stripeSubscriptionId === subscription.id &&
        ["paid_setup", "active"].includes(latest.data()?.status)) return;
    if (latest.data()?.status !== "accepted" ||
        (row.price.setupCents && paidSetup(setup.data())))
      throw new Error("Service-plan setup or quote changed during payment processing.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    if (row.price.setupCents) tx.set(setupRef, { status: "paid", amountCents: row.price.setupCents,
      source: "service_plan_v2", checkoutSessionId: session.id, paidAt: now });
    tx.update(quoteRef, { status: "paid_setup", stripeSubscriptionId: subscription.id,
      paidAt: now });
    tx.set(billingRef, { plan: row.plan, status: subscription.status,
      stripeSubscriptionId: subscription.id, stripeCustomerId: session.customer,
      monthlyAmountCents: monthly, quoteId, setupStatus: "in_progress",
      firstPaymentRefunded: false,
      activeDrivers: row.activeDrivers, tierBand: row.price.band, tierReviewRequired: false,
      updatedAt: now });
    tx.set(db().collection("managedServiceBilling").doc(carrierId), {
      status: subscription.status, stripeSubscriptionId: subscription.id,
      monthlyAmountCents: monthly, quoteId, servicePlanVersion: 2, plan: row.plan,
      setupStatus: "in_progress",
      firstPaymentRefunded: false,
      updatedAt: now,
    }, { merge: true });
    tx.create(db().collection("mail").doc(`service_plan_v2_paid_${quoteId}`), {
      to: ["aaron@weheartpaperwork.com"], category: "service_plan_payment",
      message: { subject: `Paid ${row.plan} setup: ${carrierId}`,
        text: `A customer completed checkout for ${row.plan}. Review their account and start coverage.\nAccount: ${carrierId}\nQuote: ${quoteId}` },
      createdAt: now,
    });
  });
}

export async function syncServicePlanV2Subscription(subscription: Stripe.Subscription): Promise<void> {
  if (subscription.metadata.serviceKind !== "service_plan_v2") return;
  const carrierId = id(subscription.metadata.carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const billing = await billingRef.get();
  if (billing.data()?.stripeSubscriptionId !== subscription.id) return;
  const amount = subscription.items.data.reduce((sum, item) =>
    sum + (item.price.unit_amount ?? 0) * (item.quantity ?? 1), 0);
  const cancelAt = subscription.cancel_at || (subscription.cancel_at_period_end
    ? Math.max(...subscription.items.data.map(item => item.current_period_end ?? 0)) : 0);
  await billingRef.update({ status: subscription.status,
    monthlyAmountCents: amount, cancelAtPeriodEnd: subscription.cancel_at_period_end,
    cancelAt: cancelAt ? admin.firestore.Timestamp.fromMillis(cancelAt * 1000) : null,
    updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  await db().collection("managedServiceBilling").doc(carrierId).set({
    status: subscription.status, monthlyAmountCents: amount,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    cancelAt: cancelAt ? admin.firestore.Timestamp.fromMillis(cancelAt * 1000) : null,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  if (["canceled", "unpaid", "incomplete_expired"].includes(subscription.status)) {
    const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
    const quote = await quoteRef.get();
    if (quote.data()?.stripeSubscriptionId === subscription.id &&
        ["paid_setup", "active"].includes(String(quote.data()?.status)))
      await quoteRef.update({ status: "ended",
        endedAt: admin.firestore.FieldValue.serverTimestamp() });
    const coverageRef = db().collection("managedServiceCoverage").doc(carrierId);
    const coverage = await coverageRef.get();
    if (coverage.data()?.servicePlanVersion === 2 && coverage.data()?.status === "active")
      await coverageRef.update({ status: "paused", pauseReason: "Paid service ended",
        updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  }
}

/** The driver band is the only variable price. Trucks and trailers never change it. */
async function reconcileServicePlanTier(carrierId: string): Promise<{ status: string; monthlyCents?: number }> {
  stagingOnly();
  const stripe = testStripe();
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const operationRef = db().collection("servicePlanTierOperationsV2").doc(carrierId);
  const [billing, quote, drivers] = await Promise.all([
    billingRef.get(), quoteRef.get(),
    db().collection("carriers").doc(carrierId).collection("drivers").get(),
  ]);
  const billingData = billing.data();
  const quoteData = quote.data();
  if (!billingData || !quoteData || quoteData.status !== "active" ||
      !["active", "trialing"].includes(billingData.status) ||
      billingData.cancelAtPeriodEnd === true ||
      typeof billingData.stripeSubscriptionId !== "string") return { status: "not_active" };
  const count = activeDriverCount(drivers);
  const band = driverBand(count);
  if (quoteData.price?.customRate === true) {
    const review = count !== quoteData.activeDrivers;
    await billingRef.set({ tierBand: band, activeDrivers: count,
      tierReviewRequired: review,
      updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    if (review) await db().collection("mail")
      .doc(`service_plan_custom_roster_${carrierId}_${quoteData.quoteId}_${count}`).create({
        to: ["aaron@weheartpaperwork.com"], category: "service_plan_tier_review",
        message: { subject: `Review custom-price driver count: ${quoteData.companyName || carrierId}`,
          text: `The custom-price customer now has ${count} active drivers, compared with ${quoteData.activeDrivers} at quote acceptance. Their agreed custom price stays unchanged. Review their agreement before changing it. Account: ${carrierId}` },
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }).catch(error => { if (error?.code !== 6) throw error; });
    return { status: review ? "custom_review" : "custom_current",
      monthlyCents: billingData.monthlyAmountCents };
  }
  if (band === "custom") {
    const marker = `${quoteData.quoteId}_${count}`;
    await db().collection("mail").doc(`service_plan_custom_tier_${carrierId}_${marker}`).create({
      to: ["aaron@weheartpaperwork.com"], category: "service_plan_tier_review",
      message: { subject: `Custom driver tier needed: ${quoteData.companyName || carrierId}`,
        text: `This customer now has ${count} active drivers. Their existing rate stays in place until an exact custom rate is agreed. Account: ${carrierId}` },
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(error => { if (error?.code !== 6) throw error; });
    await billingRef.set({ tierReviewRequired: true, activeDrivers: count,
      updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    return { status: "custom_review" };
  }
  const desired = servicePrice({ plan: quoteData.plan as ServicePlan,
    activeDrivers: count, setupAlreadyPaid: true }).monthlyCents;
  const subscriptionId = billingData.stripeSubscriptionId;
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.metadata.serviceKind !== "service_plan_v2" ||
      subscription.metadata.carrierId !== carrierId ||
      subscription.cancel_at_period_end || subscription.cancel_at ||
      !["active", "trialing"].includes(subscription.status) ||
      subscription.items.data.length !== 1)
    return { status: "billing_review" };
  const currentItem = subscription.items.data[0];
  if ((currentItem.price.unit_amount ?? 0) === desired && currentItem.quantity === 1) {
    await billingRef.set({ tierBand: band, activeDrivers: count, tierReviewRequired: false }, { merge: true });
    const operation = await operationRef.get();
    if (operation.data()?.status === "needs_reconciliation")
      await operationRef.set({ status: "reconciled", reconciledAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    return { status: "current", monthlyCents: desired };
  }
  const operationKey = `${subscription.id}_${currentItem.price.id}_${band}_${count}`;
  await db().runTransaction(async tx => {
    const operation = await tx.get(operationRef);
    if (operation.data()?.status === "applying" &&
        operation.data()?.startedAt?.toMillis?.() > Date.now() - 2 * 60 * 1000)
      throw new HttpsError("aborted", "A driver-tier change is already processing.");
    tx.set(operationRef, { operationKey, status: "applying", fromCents: currentItem.price.unit_amount,
      toCents: desired, activeDrivers: count, startedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  try {
    const latestDrivers = await db().collection("carriers").doc(carrierId).collection("drivers").get();
    if (activeDriverCount(latestDrivers) !== count) throw new Error("Driver count changed during billing update.");
    const currentProductId = typeof currentItem.price.product === "string"
      ? currentItem.price.product : currentItem.price.product.id;
    const currentProduct = await stripe.products.retrieve(currentProductId);
    const productId = "active" in currentProduct && currentProduct.active
      ? currentProductId
      : (await stripe.products.create({
        name: quoteData.plan === "assisted" ? "Assisted Tracking" : "Managed Support",
        active: true,
        metadata: { serviceKind: "service_plan_v2", plan: quoteData.plan },
      }, { idempotencyKey: `service_plan_tier_product_active_v2_${operationKey}` })).id;
    const nextPrice = await stripe.prices.create({ currency: "usd", unit_amount: desired,
      recurring: { interval: "month" }, product: productId,
      metadata: { serviceKind: "service_plan_v2", plan: quoteData.plan, band } },
    { idempotencyKey: `service_plan_tier_price_active_v2_${operationKey}` });
    const updated = await stripe.subscriptions.update(subscriptionId, {
      items: [{ id: currentItem.id, price: nextPrice.id, quantity: 1 }],
      proration_behavior: "none",
      metadata: { ...subscription.metadata, driverBand: band },
    }, { idempotencyKey: `service_plan_tier_update_active_v2_${operationKey}` });
    const updatedMonthly = updated.items.data.reduce((total, item) =>
      total + (item.price.unit_amount ?? 0) * (item.quantity ?? 1), 0);
    if (updatedMonthly !== desired) throw new Error("Stripe did not confirm the new monthly tier.");
    await syncServicePlanV2Subscription(updated);
    await billingRef.set({ tierBand: band, activeDrivers: count, tierReviewRequired: false,
      updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    await operationRef.set({ status: "completed", completedAt: admin.firestore.FieldValue.serverTimestamp(),
      stripePriceId: nextPrice.id }, { merge: true });
    await quoteRef.collection("events").add({ type: "driver_tier_updated", operationKey,
      activeDrivers: count, monthlyCents: desired, effective: "next_invoice",
      createdAt: admin.firestore.FieldValue.serverTimestamp() });
    const email = String(quoteData.preferredEmail || "");
    if (email.includes("@")) await db().collection("mail").doc(`service_plan_tier_${operationKey}`).create({
      to: [email], category: "service_plan_tier_change",
      message: { subject: "Your We Heart Paperwork monthly tier changed",
        text: `Your account now has ${count} active drivers, in the ${band} driver tier. Your next monthly bill for ${quoteData.plan === "assisted" ? "Assisted Tracking" : "Managed Support"} is ${"$" + (desired / 100).toFixed(2)}. We did not add a midcycle charge. Your free app and records continue if you end paid help. Reply to this email if your driver count is incorrect.` },
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(error => { if (error?.code !== 6) throw error; });
    return { status: "updated", monthlyCents: desired };
  } catch (error) {
    await operationRef.set({ status: "needs_reconciliation", error: String(error).slice(0, 500),
      updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    throw error;
  }
}

export const reconcileServicePlanTierV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly(); owner(request.auth);
  return reconcileServicePlanTier(id(request.data?.carrierId));
});

export const reconcileServicePlanTierOnDriverChangeV2 = onDocumentWritten({
  document: "carriers/{carrierId}/drivers/{driverId}", region: "us-central1",
  secrets: [stripeSecretKey],
}, async event => {
  if (!servicePlansEnabled(projectId(), process.env.SERVICE_PLANS_V2_ENABLED)) return;
  if (event.data?.before.data()?.status === event.data?.after.data()?.status &&
      event.data?.before.exists === event.data?.after.exists) return;
  await reconcileServicePlanTier(event.params.carrierId);
});

export const reconcileServicePlanTiersDailyV2 = onSchedule({
  schedule: "0 5 * * *", timeZone: "America/Los_Angeles", region: "us-central1",
  secrets: [stripeSecretKey], retryCount: 1,
}, async () => {
  if (!servicePlansEnabled(projectId(), process.env.SERVICE_PLANS_V2_ENABLED)) return;
  const rows = await db().collection("servicePlanBillingV2").where("status", "in", ["active", "trialing"]).get();
  for (const row of rows.docs) {
    try { await reconcileServicePlanTier(row.id); }
    catch (error) { console.error("Service tier review failed", row.id, error); }
  }
});

export const endServicePlanV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const billing = await db().collection("servicePlanBillingV2").doc(carrierId).get();
  const subscriptionId = billing.data()?.stripeSubscriptionId;
  if (typeof subscriptionId !== "string")
    throw new HttpsError("failed-precondition", "No paid Assisted or Managed plan is active.");
  const stripe = testStripe();
  const current = await stripe.subscriptions.retrieve(subscriptionId);
  if (current.metadata.carrierId !== carrierId || current.metadata.serviceKind !== "service_plan_v2")
    throw new HttpsError("failed-precondition", "This subscription does not match your account.");
  if (!current.cancel_at_period_end && !current.cancel_at &&
      ["active", "trialing", "past_due"].includes(current.status))
    await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true },
      { idempotencyKey: `service_plan_v2_end_${subscriptionId}` });
  const latest = await stripe.subscriptions.retrieve(subscriptionId);
  await syncServicePlanV2Subscription(latest);
  return { status: latest.status, cancelAtPeriodEnd: latest.cancel_at_period_end };
});

/** Keep Stripe's two end paths explicit. Immediate end does not create an invoice or prorated credit. */
export async function endOwnerServicePlanSubscriptionV2(stripe: Stripe, current: Stripe.Subscription,
  when: "period_end" | "now"): Promise<Stripe.Subscription> {
  if (when === "now")
    return stripe.subscriptions.cancel(current.id, { prorate: false, invoice_now: false },
      { idempotencyKey: `owner_service_plan_v2_now_${current.id}` });
  if (current.cancel_at_period_end || current.cancel_at) return current;
  await stripe.subscriptions.update(current.id, { cancel_at_period_end: true },
    { idempotencyKey: `owner_service_plan_v2_period_end_${current.id}` });
  return stripe.subscriptions.retrieve(current.id);
}

/** An owner can end only the selected Assisted or Managed subscription; the free app stays available. */
export const endOwnerServicePlanV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const quoteId = id(request.data?.quoteId);
  const when = request.data?.when;
  if (when !== "period_end" && when !== "now")
    throw new HttpsError("invalid-argument", "Choose when paid help should end.");
  const [quote, billing] = await Promise.all([
    db().collection("servicePlanQuotesV2").doc(carrierId).get(),
    db().collection("servicePlanBillingV2").doc(carrierId).get(),
  ]);
  const savedQuote = quote.data();
  const savedBilling = billing.data();
  if (!savedQuote || !savedBilling || savedQuote.quoteId !== quoteId ||
      savedBilling.quoteId !== quoteId ||
      !["paid_setup", "active"].includes(savedQuote.status) ||
      typeof savedBilling.stripeSubscriptionId !== "string")
    throw new HttpsError("failed-precondition", "This paid plan has changed. Refresh before ending it.");
  const stripe = testStripe();
  const subscriptionId = savedBilling.stripeSubscriptionId;
  const current = await stripe.subscriptions.retrieve(subscriptionId);
  if (current.metadata.carrierId !== carrierId ||
      current.metadata.quoteId !== quoteId ||
      current.metadata.serviceKind !== "service_plan_v2" ||
      current.customer !== savedBilling.stripeCustomerId)
    throw new HttpsError("failed-precondition", "Stripe billing does not match this active paid plan. Refresh before ending it.");
  if (current.status === "canceled") {
    await syncServicePlanV2Subscription(current);
    return { status: "canceled", cancelAtPeriodEnd: false, endAtMillis: null };
  }
  if (!["active", "trialing", "past_due"].includes(current.status))
    throw new HttpsError("failed-precondition", "Stripe billing does not match this active paid plan. Refresh before ending it.");
  const latest = await endOwnerServicePlanSubscriptionV2(stripe, current, when);
  await syncServicePlanV2Subscription(latest);
  await db().collection("servicePlanBillingV2").doc(carrierId).collection("ownerActions")
    .doc(`${subscriptionId}_${when}`).set({
      action: when === "now" ? "ended_immediately" : "scheduled_to_end",
      actor, quoteId, stripeSubscriptionId: subscriptionId,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  return { status: latest.status, cancelAtPeriodEnd: latest.cancel_at_period_end,
    endAtMillis: latest.cancel_at ? latest.cancel_at * 1000 :
      latest.cancel_at_period_end
        ? Math.max(...latest.items.data.map(item => item.current_period_end ?? 0)) * 1000 : null };
});

export const createServicePlanPortalV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const billing = await db().collection("servicePlanBillingV2").doc(carrierId).get();
  const subscriptionId = billing.data()?.stripeSubscriptionId;
  const customerId = billing.data()?.stripeCustomerId;
  if (typeof subscriptionId !== "string" || typeof customerId !== "string")
    throw new HttpsError("failed-precondition", "No paid plan billing profile is available.");
  const stripe = testStripe();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.metadata.serviceKind !== "service_plan_v2" ||
      subscription.metadata.carrierId !== carrierId || subscription.customer !== customerId)
    throw new HttpsError("failed-precondition", "This billing profile does not match your account.");
  const configuration = await stripe.billingPortal.configurations.create({
    name: "We Heart Paperwork paid help: payment methods and invoices",
    features: { payment_method_update: { enabled: true }, invoice_history: { enabled: true },
      subscription_cancel: { enabled: false }, subscription_update: { enabled: false } },
  }, { idempotencyKey: "whp_service_plan_v2_payment_portal_v1" });
  const returnBase = approvedCheckoutReturnBaseUrl(request.data?.returnOrigin, projectId());
  const session = await stripe.billingPortal.sessions.create({ customer: customerId,
    configuration: configuration.id, return_url: `${returnBase}/settings` });
  return { url: session.url };
});

export const startServicePlanV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const carrierRef = db().collection("carriers").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const coverageRef = db().collection("managedServiceCoverage").doc(carrierId);
  const [carrier, quote, billing, setup, drivers, vehicles] = await Promise.all([
    carrierRef.get(), quoteRef.get(), billingRef.get(), setupRef.get(),
    carrierRef.collection("drivers").get(),
    carrierRef.collection("vehicles").get(),
  ]);
  if (!carrier.exists || carrier.data()?.billing?.status !== "free" ||
      quote.data()?.status !== "paid_setup" || !quote.data()?.acceptedAt ||
      quote.data()?.acceptedBy !== carrierId ||
      billing.data()?.quoteId !== quote.data()?.quoteId ||
      !["active", "trialing"].includes(String(billing.data()?.status)) ||
      billing.data()?.cancelAtPeriodEnd === true ||
      !paidSetup(setup.data()) ||
      ((quote.data()?.intake?.drivers?.length || quote.data()?.intake?.trucks?.length ||
        quote.data()?.intake?.trailers?.length) && quote.data()?.intakeConfirmed !== true) ||
      activeDriverCount(drivers) !== quote.data()?.activeDrivers)
    throw new HttpsError("failed-precondition", "Payment, accepted scope, setup, and driver count must match before service starts.");
  const subscription = await testStripe().subscriptions.retrieve(billing.data()!.stripeSubscriptionId);
  const stripeMonthly = subscription.items.data.reduce((sum, item) =>
    sum + (item.price.unit_amount ?? 0) * (item.quantity ?? 1), 0);
  if (subscription.metadata.serviceKind !== "service_plan_v2" ||
      subscription.metadata.carrierId !== carrierId ||
      subscription.metadata.quoteId !== quote.data()?.quoteId ||
      subscription.cancel_at_period_end || subscription.cancel_at ||
      subscription.status !== "active" ||
      stripeMonthly !== quote.data()?.price?.monthlyCents)
    throw new HttpsError("failed-precondition", "The paid Stripe plan differs from this quote. Review billing before starting service.");
  await db().runTransaction(async tx => {
    const [latestQuote, latestBilling, latestCoverage, latestDrivers, latestVehicles] = await Promise.all([
      tx.get(quoteRef), tx.get(billingRef), tx.get(coverageRef),
      tx.get(carrierRef.collection("drivers")), tx.get(carrierRef.collection("vehicles")),
    ]);
    const initialDriverIds = drivers.docs.filter(row => row.data().status !== "inactive").map(row => row.id);
    const initialVehicleIds = vehicles.docs.filter(row => row.data().status !== "inactive").map(row => row.id);
    const liveDriverIds = latestDrivers.docs.filter(row => row.data().status !== "inactive").map(row => row.id);
    const liveVehicleIds = latestVehicles.docs.filter(row => row.data().status !== "inactive").map(row => row.id);
    if (latestQuote.data()?.status !== "paid_setup" ||
        latestBilling.data()?.quoteId !== latestQuote.data()?.quoteId ||
        !["active", "trialing"].includes(String(latestBilling.data()?.status)) ||
        latestCoverage.data()?.status === "active" ||
        JSON.stringify(initialDriverIds) !== JSON.stringify(liveDriverIds) ||
        JSON.stringify(initialVehicleIds) !== JSON.stringify(liveVehicleIds))
      throw new HttpsError("aborted", "Service status changed. Refresh before starting.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.set(coverageRef, { status: "active", servicePlanVersion: 2,
      serviceLevel: latestQuote.data()!.plan,
      areas: { company: true, drivers: true, fleet: true },
      effectiveDate: new Date().toISOString().slice(0, 10),
      consentReference: `Accepted quote ${latestQuote.data()!.quoteId}`,
      managedUnitIds: {
        driverIds: liveDriverIds,
        vehicleIds: liveVehicleIds,
      }, updatedAt: now, updatedBy: actor,
      createdAt: now }, { merge: true });
    tx.update(quoteRef, { status: "active", activatedAt: now, activatedBy: actor });
    tx.update(billingRef, { setupStatus: "complete", activatedAt: now });
    tx.set(db().collection("managedServiceBilling").doc(carrierId),
      { setupStatus: "complete", updatedAt: now }, { merge: true });
    tx.set(db().collection("managedServiceRequests").doc(carrierId), {
      status: "v2_active", companyName: carrier.data()?.companyName || "Company",
      accountEmail: quote.data()?.preferredEmail,
      preferredEmail: quote.data()?.preferredEmail,
      preferredPhone: quote.data()?.preferredPhone,
      textPermission: quote.data()?.textPermission,
      updatedAt: now,
    }, { merge: true });
    tx.create(coverageRef.collection("events").doc(), { type: "service_plan_v2_started",
      actor, plan: latestQuote.data()!.plan, quoteId: latestQuote.data()!.quoteId,
      createdAt: now });
  });
  return { started: true };
});

/** Freeze the initial unit scope for V2 plans activated before explicit IDs were saved. */
export const initializeServicePlanV2UnitScope = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const carrierRef = db().collection("carriers").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const coverageRef = db().collection("managedServiceCoverage").doc(carrierId);
  return db().runTransaction(async tx => {
    const [carrier, quote, billing, coverage, drivers, vehicles] = await Promise.all([
      tx.get(carrierRef), tx.get(quoteRef), tx.get(billingRef), tx.get(coverageRef),
      tx.get(carrierRef.collection("drivers")), tx.get(carrierRef.collection("vehicles")),
    ]);
    if (coverage.data()?.managedUnitIds != null) return { initialized: false };
    if (!carrier.exists || carrier.data()?.deletingAccount === true ||
        quote.data()?.status !== "active" || !quote.data()?.activatedAt ||
        coverage.data()?.status !== "active" || coverage.data()?.servicePlanVersion !== 2 ||
        coverage.data()?.serviceLevel !== quote.data()?.plan ||
        billing.data()?.quoteId !== quote.data()?.quoteId ||
        !["active", "trialing"].includes(String(billing.data()?.status)))
      throw new HttpsError("failed-precondition", "An active paid V2 plan is required for this repair.");
    const activeDrivers = drivers.docs.filter(row => row.data().status !== "inactive");
    const activeVehicles = vehicles.docs.filter(row => row.data().status !== "inactive");
    if (activeDrivers.length !== quote.data()?.activeDrivers ||
        [...activeDrivers, ...activeVehicles].some(row =>
          !row.data().createdAt?.toMillis ||
          row.data().createdAt.toMillis() > quote.data()!.activatedAt.toMillis()))
      throw new HttpsError("failed-precondition", "Units changed after activation. Review the starting scope manually.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(coverageRef, { managedUnitIds: {
      driverIds: activeDrivers.map(row => row.id),
      vehicleIds: activeVehicles.map(row => row.id),
    }, updatedAt: now, updatedBy: actor });
    tx.create(coverageRef.collection("events").doc(), { type: "v2_initial_unit_scope_recorded",
      actor, driverIds: activeDrivers.map(row => row.id),
      vehicleIds: activeVehicles.map(row => row.id), createdAt: now });
    return { initialized: true, drivers: activeDrivers.length, vehicles: activeVehicles.length };
  });
});

/** Review roster changes under an active all-inclusive V2 plan. No Stripe item is changed. */
export const reviewServicePlanV2Unit = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const collectionId = request.data?.collectionId;
  if (collectionId !== "drivers" && collectionId !== "vehicles")
    throw new HttpsError("invalid-argument", "Choose a driver or vehicle.");
  const unitId = id(request.data?.unitId);
  const action = request.data?.action;
  if (action !== "enroll" && action !== "remove")
    throw new HttpsError("invalid-argument", "Choose a review action.");
  const carrierRef = db().collection("carriers").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const coverageRef = db().collection("managedServiceCoverage").doc(carrierId);
  const unitRef = carrierRef.collection(collectionId).doc(unitId);
  const currentBilling = await billingRef.get();
  const subscriptionId = currentBilling.data()?.stripeSubscriptionId;
  if (typeof subscriptionId !== "string")
    throw new HttpsError("failed-precondition", "No paid service plan is linked to this company.");
  const subscription = await testStripe().subscriptions.retrieve(subscriptionId);
  if (subscription.metadata.serviceKind !== "service_plan_v2" ||
      subscription.metadata.carrierId !== carrierId ||
      subscription.status !== "active")
    throw new HttpsError("failed-precondition", "The paid plan is no longer active. Review billing before changing support.");
  if (action === "enroll" && (subscription.cancel_at_period_end || subscription.cancel_at))
    throw new HttpsError("failed-precondition", "Paid help is ending. New units cannot be added to support.");
  return db().runTransaction(async tx => {
    const [carrier, quote, billing, coverage, unit, drivers] = await Promise.all([
      tx.get(carrierRef), tx.get(quoteRef), tx.get(billingRef),
      tx.get(coverageRef), tx.get(unitRef),
      collectionId === "drivers" ? tx.get(carrierRef.collection("drivers")) : Promise.resolve(null),
    ]);
    if (!carrier.exists || carrier.data()?.deletingAccount === true ||
        quote.data()?.status !== "active" ||
        !["active", "trialing"].includes(String(billing.data()?.status)) ||
        (action === "enroll" && billing.data()?.cancelAtPeriodEnd === true) ||
        billing.data()?.stripeSubscriptionId !== subscriptionId ||
        billing.data()?.quoteId !== quote.data()?.quoteId ||
        coverage.data()?.status !== "active" ||
        coverage.data()?.servicePlanVersion !== 2 ||
        coverage.data()?.serviceLevel !== quote.data()?.plan)
      throw new HttpsError("failed-precondition", "An active paid service plan is required. Refresh the company before reviewing units.");
    if (collectionId === "drivers" && action === "enroll" &&
        (billing.data()?.tierReviewRequired === true ||
          billing.data()?.activeDrivers !== activeDriverCount(drivers!)))
      throw new HttpsError("failed-precondition",
        "Verify the active driver count and next billing tier before changing driver support.");
    const field = collectionId === "drivers" ? "driverIds" : "vehicleIds";
    const selected = coverage.data()?.managedUnitIds?.[field];
    if (!Array.isArray(selected))
      throw new HttpsError("failed-precondition", "Confirm the initial covered units before reviewing changes.");
    if (!unit.exists || (action === "enroll" && unit.data()?.status === "inactive") ||
        (action === "remove" && unit.data()?.status !== "inactive"))
      throw new HttpsError("failed-precondition", "The unit status changed. Refresh the company.");
    if (selected.includes(unitId) === (action === "enroll"))
      return { changed: false };
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(coverageRef, {
      [`managedUnitIds.${field}`]: action === "enroll"
        ? admin.firestore.FieldValue.arrayUnion(unitId)
        : admin.firestore.FieldValue.arrayRemove(unitId),
      updatedAt: now, updatedBy: actor,
    });
    tx.create(coverageRef.collection("events").doc(), {
      type: action === "enroll" ? "v2_unit_reviewed_in" : "v2_inactive_unit_reviewed_out",
      actor, collectionId, unitId, createdAt: now,
    });
    return { changed: true };
  });
});

/** Owner enters the customer's quoted new units only after payment and record review. */
export const enterServicePlanIntakeV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const billingRef = db().collection("servicePlanBillingV2").doc(carrierId);
  const carrierRef = db().collection("carriers").doc(carrierId);
  const [quote, billing, drivers, vehicles] = await Promise.all([
    quoteRef.get(), billingRef.get(), carrierRef.collection("drivers").get(),
    carrierRef.collection("vehicles").get(),
  ]);
  const row = quote.data();
  if (!row || row.status !== "paid_setup" ||
      billing.data()?.quoteId !== row.quoteId ||
      !["active", "trialing"].includes(String(billing.data()?.status)) ||
      billing.data()?.cancelAtPeriodEnd === true)
    throw new HttpsError("failed-precondition", "A current paid quote awaiting setup is required.");
  if (row.intakeConfirmed === true) return { alreadyConfirmed: true, driversAdded: 0, vehiclesAdded: 0 };
  const expected = row.intake || { drivers: [], trucks: [], trailers: [] };
  let intake;
  try { intake = managedIntake(request.data?.intake, { drivers: true, fleet: true }); }
  catch (error) { throw new HttpsError("invalid-argument", String(error)); }
  const sameList = (actual: string[], quoted: string[]) =>
    JSON.stringify(actual.map(value => value.trim().toLowerCase()).sort()) ===
    JSON.stringify(quoted.map(value => value.trim().toLowerCase()).sort());
  if (!sameList(intake.drivers.map(item => item.name), expected.drivers) ||
      !sameList(intake.vehicles.filter(item => item.type === "truck").map(item => item.unitNumber), expected.trucks) ||
      !sameList(intake.vehicles.filter(item => item.type === "trailer").map(item => item.unitNumber), expected.trailers))
    throw new HttpsError("failed-precondition", "Setup details must match the customer's accepted unit list. Ask them to confirm a changed list before adding records.");
  let roster;
  try { roster = managedRoster(carrierId, { drivers: true, fleet: true }, intake,
    drivers.docs.map(item => ({ id: item.id, data: item.data() })),
    vehicles.docs.map(item => ({ id: item.id, data: item.data() }))); }
  catch (error) { throw new HttpsError("failed-precondition", String(error)); }
  if (roster.drivers !== row.activeDrivers)
    throw new HttpsError("failed-precondition", "The active driver roster differs from the paid quote. Review the quote before adding records.");
  const batch = db().batch();
  for (const { id: newId, row: driver } of roster.newDrivers) {
    batch.create(carrierRef.collection("drivers").doc(newId), {
      ...driver, status: "active", inactiveAt: null, rehiredAt: null,
      mvrDue: "", clearinghouseDue: "", roadTestOnFile: false,
      employmentApplicationOnFile: false, initialMvrOnFile: false,
      preEmploymentClearinghouseQueryComplete: false, preEmploymentDrugTestComplete: false,
      speStatus: "missing", lcvStatus: "missing", previousEmployerInvestigationComplete: false,
      source: "service_plan_v2_intake", createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  for (const { id: newId, row: vehicle } of roster.newVehicles) {
    batch.create(carrierRef.collection("vehicles").doc(newId), {
      ...vehicle, year: "", make: "", model: "", plateNumber: "", registrationState: "",
      registrationPermanent: vehicle.registrationPermanent, status: "active", source: "service_plan_v2_intake",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  batch.update(quoteRef, { intakeConfirmed: true,
    intakeConfirmedAt: admin.firestore.FieldValue.serverTimestamp(), intakeConfirmedBy: actor,
    intakeUnitsAdded: { drivers: roster.newDrivers.length, vehicles: roster.newVehicles.length } });
  batch.create(quoteRef.collection("events").doc(), { type: "intake_entered", actor,
    driversAdded: roster.newDrivers.length, vehiclesAdded: roster.newVehicles.length,
    createdAt: admin.firestore.FieldValue.serverTimestamp() });
  try { await batch.commit(); }
  catch { throw new HttpsError("aborted", "Records changed during setup. Refresh and review before retrying."); }
  return { alreadyConfirmed: false, driversAdded: roster.newDrivers.length,
    vehiclesAdded: roster.newVehicles.length };
});

export const listServicePlansV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly(); owner(request.auth);
  const cursor = request.data?.cursor === undefined ? null : id(request.data.cursor);
  let query = db().collection("servicePlanQuotesV2")
    .orderBy(admin.firestore.FieldPath.documentId()).limit(51);
  if (cursor) query = query.startAfter(cursor);
  const quotes = await query.get();
  const accounts = await Promise.all(quotes.docs.slice(0, 50).map(async row => {
    const [carrier, billing, coverage, onboarding] = await Promise.all([
      db().collection("carriers").doc(row.id).get(),
      db().collection("servicePlanBillingV2").doc(row.id).get(),
      db().collection("managedServiceCoverage").doc(row.id).get(),
      db().collection("paidOnboardingV2").doc(row.id).get(),
    ]);
    if (!carrier.exists || carrier.data()?.deletingAccount === true) return null;
    return { carrierId: row.id, ...publicQuote(row.data()),
      billingStatus: billing.data()?.status || null,
      billingMonthlyCents: billing.data()?.monthlyAmountCents ?? null,
      firstPaymentRefunded: billing.data()?.firstPaymentRefunded === true,
      onboardingStatus: onboarding.data()?.purchaseKey === `plan:${row.data()?.quoteId}`
        ? onboarding.data()?.status || "not_started" : "not_started",
      currentDriverCount: billing.data()?.activeDrivers ?? null,
      unitScopeNeedsReview: coverage.data()?.servicePlanVersion === 2 &&
        coverage.data()?.status === "active" && coverage.data()?.managedUnitIds == null,
      tierReviewRequired: billing.data()?.tierReviewRequired === true,
      cancelAtPeriodEnd: billing.data()?.cancelAtPeriodEnd === true,
      cancelAtMillis: billing.data()?.cancelAt?.toMillis?.() ?? null };
  }));
  return { accounts: accounts.filter((row): row is NonNullable<typeof row> => row !== null),
    nextCursor: quotes.size > 50 ? quotes.docs[49].id : null };
});

export const listFreeSetupRequestsV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly(); owner(request.auth);
  const cursor = request.data?.cursor === undefined ? null : id(request.data.cursor);
  let query = db().collection("serviceSetupV2")
    .orderBy(admin.firestore.FieldPath.documentId()).limit(51);
  if (cursor) query = query.startAfter(cursor);
  const rows = await query.get();
  const accounts = await Promise.all(rows.docs.slice(0, 50).filter(row => row.data().source === "free_setup_v2")
    .map(async row => {
      const [carrier, onboarding] = await Promise.all([
        db().collection("carriers").doc(row.id).get(),
        db().collection("paidOnboardingV2").doc(row.id).get(),
      ]);
      if (!carrier.exists || carrier.data()?.deletingAccount === true) return null;
      return { carrierId: row.id, status: row.data().workStatus || "awaiting_setup",
        onboardingStatus: onboarding.data()?.purchaseKey === `setup:${row.data().checkoutSessionId}`
          ? onboarding.data()?.status || "not_started" : "not_started",
        contactEmail: row.data().contactEmail || "", paidAtMillis: row.data().paidAt?.toMillis?.() ?? null };
    }));
  return { accounts: accounts.filter((row): row is NonNullable<typeof row> => row !== null),
    nextCursor: rows.size > 50 ? rows.docs[49].id : null };
});

export const completeFreeSetupWorkV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 500) : "";
  if (note.length < 12)
    throw new HttpsError("invalid-argument", "Record what you entered and how you verified it.");
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  await db().runTransaction(async tx => {
    const setup = await tx.get(setupRef);
    if (setup.data()?.status !== "paid" || setup.data()?.source !== "free_setup_v2" ||
        setup.data()?.workStatus === "complete")
      throw new HttpsError("failed-precondition", "This free-account setup is not awaiting work.");
    if (!setup.data()?.workspaceOpenedAt)
      throw new HttpsError("failed-precondition", "Open the customer's one-time setup workspace and review their records before marking setup complete.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(setupRef, { workStatus: "complete", completedAt: now, completedBy: actor, completionNote: note });
    tx.create(setupRef.collection("events").doc(), { type: "setup_work_completed", actor, note, createdAt: now });
  });
  return { completed: true };
});

/** Enter a verified starting unit for a paid one-time setup, without starting recurring support. */
export const addFreeSetupUnitV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const carrierId = id(request.data?.carrierId);
  const verificationNote = typeof request.data?.verificationNote === "string"
    ? request.data.verificationNote.trim().slice(0, 500) : "";
  if (verificationNote.length < 8)
    throw new HttpsError("invalid-argument", "Record where you verified this new unit.");
  const carrierRef = db().collection("carriers").doc(carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const coverageRef = db().collection("managedServiceCoverage").doc(carrierId);
  const [carrier, setup, coverage, drivers, vehicles] = await Promise.all([
    carrierRef.get(), setupRef.get(), coverageRef.get(), carrierRef.collection("drivers").get(),
    carrierRef.collection("vehicles").get(),
  ]);
  if (!carrier.exists || !freeSetupOpen(setup.data(), carrier.data(), coverage.data()) ||
      !setup.data()?.workspaceOpenedAt)
    throw new HttpsError("failed-precondition", "Open paid one-time setup work is required.");
  let intake;
  try { intake = managedIntake(request.data?.intake, { drivers: true, fleet: true }); }
  catch (error) { throw new HttpsError("invalid-argument", String(error)); }
  if (intake.drivers.length + intake.vehicles.length !== 1)
    throw new HttpsError("invalid-argument", "Enter one verified driver, truck, or trailer at a time.");
  let roster;
  try { roster = managedRoster(carrierId, { drivers: true, fleet: true }, intake,
    drivers.docs.map(row => ({ id: row.id, data: row.data() })),
    vehicles.docs.map(row => ({ id: row.id, data: row.data() }))); }
  catch (error) { throw new HttpsError("failed-precondition", String(error)); }
  if (roster.newDrivers.length + roster.newVehicles.length === 0)
    return { added: false, message: "This unit is already on the customer's dashboard. Review its dates below." };
  await db().runTransaction(async tx => {
    const newRefs = [
      ...roster.newDrivers.map(row => carrierRef.collection("drivers").doc(row.id)),
      ...roster.newVehicles.map(row => carrierRef.collection("vehicles").doc(row.id)),
    ];
    const [liveSetup, liveCarrier, liveCoverage, ...existing] = await Promise.all([
      tx.get(setupRef), tx.get(carrierRef), tx.get(coverageRef), ...newRefs.map(ref => tx.get(ref)),
    ]);
    if (!liveCarrier.exists || !freeSetupOpen(liveSetup.data(), liveCarrier.data(), liveCoverage.data()))
      throw new HttpsError("failed-precondition", "This one-time setup is no longer open.");
    if (existing.some(row => row.exists))
      throw new HttpsError("aborted", "This unit was added while you were editing. Refresh before retrying.");
    for (const { id: unitId, row } of roster.newDrivers) tx.create(carrierRef.collection("drivers").doc(unitId), {
      ...row, status: "active", inactiveAt: null, rehiredAt: null, mvrDue: "", clearinghouseDue: "",
      roadTestOnFile: false, employmentApplicationOnFile: false, initialMvrOnFile: false,
      preEmploymentClearinghouseQueryComplete: false, preEmploymentDrugTestComplete: false,
      previousEmployerInvestigationComplete: false, speStatus: "missing", lcvStatus: "missing",
      source: "free_setup_v2", createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    for (const { id: unitId, row } of roster.newVehicles) tx.create(carrierRef.collection("vehicles").doc(unitId), {
      ...row, year: "", make: "", model: "", plateNumber: "", registrationState: "",
      registrationPermanent: row.registrationPermanent, status: "active", source: "free_setup_v2",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
    });
    tx.create(setupRef.collection("events").doc(), { type: "setup_unit_entered", actor,
      driverIds: roster.newDrivers.map(row => row.id), vehicleIds: roster.newVehicles.map(row => row.id),
      verificationNote, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { added: true, message: "Saved to the customer's free dashboard. No recurring support was started." };
});

export const createFreeSetupCheckoutV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const stripe = testStripe();
  const carrier = await db().collection("carriers").doc(carrierId).get();
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const checkoutRef = db().collection("serviceSetupCheckoutV2").doc(carrierId);
  const quoteRef = db().collection("servicePlanQuotesV2").doc(carrierId);
  const [setup, checkout, quote] = await Promise.all([
    setupRef.get(), checkoutRef.get(), quoteRef.get(),
  ]);
  if (carrier.data()?.billing?.status !== "free" || carrier.data()?.deletingAccount === true)
    throw new HttpsError("failed-precondition", "Free account access is required.");
  if (paidSetup(setup.data()))
    throw new HttpsError("failed-precondition", "Account setup has already been paid or waived.");
  if (["accepted", "paid_setup", "active"].includes(String(quote.data()?.status)))
    throw new HttpsError("failed-precondition", "A paid service quote is in progress. Its checkout includes setup.");
  if (typeof checkout.data()?.sessionId === "string") {
    const previous = await stripe.checkout.sessions.retrieve(checkout.data()!.sessionId);
    if (previous.status === "open" && previous.url) return { url: previous.url };
    if (previous.status === "complete")
      throw new HttpsError("failed-precondition", "Setup payment is processing. Refresh your account before retrying.");
  }
  const base = approvedCheckoutReturnBaseUrl(request.data?.returnOrigin, projectId());
  const generation = Number(checkout.data()?.generation || 0) +
    (typeof checkout.data()?.sessionId === "string" ? 1 : 0);
  const returnToken = randomUUID();
  const session = await stripe.checkout.sessions.create({
    mode: "payment", client_reference_id: carrierId,
    customer_email: String(request.auth?.token.email || ""),
    line_items: [{ price_data: { currency: "usd", unit_amount: 9900,
      product_data: { name: "One-time account setup" } }, quantity: 1 }],
    metadata: { serviceKind: "free_setup_v2", carrierId },
    success_url: `${base}/service-plan?setup=success&return=${returnToken}`,
    cancel_url: `${base}/service-plan?setup=cancel&return=${returnToken}`,
  }, { idempotencyKey: `free_setup_v2_${carrierId}_${generation}` });
  if (!session.url || !session.id.startsWith(stripeModeForProject(projectId()).sessionPrefix))
    throw new HttpsError("internal", "Setup checkout payment mode does not match this site.");
  await checkoutRef.set({ sessionId: session.id, status: "open",
    generation,
    createdAt: admin.firestore.FieldValue.serverTimestamp() });
  return { url: session.url };
});

export async function handleFreeSetupV2Checkout(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.serviceKind !== "free_setup_v2") return;
  const carrierId = id(session.metadata.carrierId);
  const setupRef = db().collection("serviceSetupV2").doc(carrierId);
  const checkoutRef = db().collection("serviceSetupCheckoutV2").doc(carrierId);
  if (session.mode !== "payment" || session.payment_status !== "paid" ||
      session.amount_total !== 9900 || session.client_reference_id !== carrierId)
    throw new Error("Free setup checkout is unpaid or does not match the agreed $99 price.");
  await db().runTransaction(async tx => {
    const [setup, checkout] = await Promise.all([tx.get(setupRef), tx.get(checkoutRef)]);
    if (paidSetup(setup.data())) {
      if (setup.data()?.checkoutSessionId === session.id) return;
      throw new Error("Setup was already paid in a different checkout.");
    }
    if (checkout.data()?.sessionId !== session.id)
      throw new Error("Free setup checkout was not recorded for this company.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.set(setupRef, { status: "paid", amountCents: 9900, source: "free_setup_v2",
      checkoutSessionId: session.id, paidAt: now, workStatus: "awaiting_setup",
      contactEmail: session.customer_details?.email || session.customer_email || "" });
    tx.update(checkoutRef, { status: "paid", paidAt: now });
    tx.create(db().collection("mail").doc(`free_setup_v2_paid_${session.id}`), {
      to: ["aaron@weheartpaperwork.com"], category: "free_setup_payment",
      message: { subject: `Free account setup purchased: ${carrierId}`,
        text: `A customer paid $99 for optional account setup. Contact them to gather records.\nAccount: ${carrierId}` },
      createdAt: now,
    });
  });
}

/** A one-time DQ-file purchase for a driver already on the customer's dashboard. */
export const listDqFileOrdersV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = uid(request.auth);
  if (request.data?.owner === true) {
    owner(request.auth);
    const cursor = request.data?.cursor === undefined ? null : request.data.cursor;
    if (cursor !== null && (typeof cursor !== "string" || !/^[A-Za-z0-9_-]{3,257}$/.test(cursor)))
      throw new HttpsError("invalid-argument", "Invalid order page.");
    let query = db().collection("dqFileOrdersV2").where("status", "==", "paid")
      .orderBy(admin.firestore.FieldPath.documentId()).limit(51);
    if (cursor) query = query.startAfter(cursor);
    const orders = await query.get();
    return { orders: orders.docs.slice(0, 50).map(row => ({ id: row.id, ...row.data(),
      paidAtMillis: row.data().paidAt?.toMillis?.() ?? null })),
      nextCursor: orders.size > 50 ? orders.docs[49].id : null };
  }
  const carrier = await db().collection("carriers").doc(actor).get();
  if (!carrier.exists || carrier.data()?.deletingAccount === true)
    throw new HttpsError("failed-precondition", "This company account is unavailable.");
  const [drivers, orders] = await Promise.all([
    carrier.ref.collection("drivers").get(),
    db().collection("dqFileOrdersV2").where("carrierId", "==", actor).get(),
  ]);
  return { drivers: drivers.docs.filter(row => row.data().status !== "inactive")
    .map(row => ({ id: row.id, name: String(row.data().name || "Driver") })),
    orders: orders.docs.map(row => ({ id: row.id, driverId: row.data().driverId,
      driverName: row.data().driverName, status: row.data().status,
      paidAtMillis: row.data().paidAt?.toMillis?.() ?? null })) };
});

export const createDqFileCheckoutV2 = onCall({ region: "us-central1", secrets: [stripeSecretKey] }, async request => {
  stagingOnly();
  const carrierId = uid(request.auth);
  const driverId = id(request.data?.driverId);
  const stripe = testStripe();
  const carrierRef = db().collection("carriers").doc(carrierId);
  const [carrier, driver] = await Promise.all([carrierRef.get(), carrierRef.collection("drivers").doc(driverId).get()]);
  if (!carrier.exists || carrier.data()?.deletingAccount === true ||
      carrier.data()?.onboardingComplete !== true ||
      !["free", "active", "trialing"].includes(String(carrier.data()?.billing?.status)))
    throw new HttpsError("failed-precondition", "An active company account is required.");
  if (!driver.exists || driver.data()?.status === "inactive")
    throw new HttpsError("failed-precondition", "Choose an active driver on your dashboard.");
  const orderRef = db().collection("dqFileOrdersV2").doc(`${carrierId}_${driverId}`);
  const previous = await orderRef.get();
  if (["paid", "complete"].includes(String(previous.data()?.status)))
    throw new HttpsError("failed-precondition", "DQ-file preparation for this driver was already purchased. Contact us if you need another file.");
  let generation = Number(previous.data()?.generation || 0);
  if (typeof previous.data()?.checkoutSessionId === "string") {
    const old = await stripe.checkout.sessions.retrieve(previous.data()!.checkoutSessionId);
    if (old.status === "open" && old.url) return { url: old.url };
    if (old.status === "complete")
      throw new HttpsError("failed-precondition", "Your payment is processing. Refresh the order status before trying again.");
    generation += 1;
  }
  const base = approvedCheckoutReturnBaseUrl(request.data?.returnOrigin, projectId());
  const session = await stripe.checkout.sessions.create({
    mode: "payment", client_reference_id: carrierId,
    customer_email: String(request.auth?.token.email || ""),
    line_items: [{ price_data: { currency: "usd", unit_amount: 9900,
      product_data: { name: "Driver qualification file preparation",
        description: "Our preparation work only. Outside records and filing fees may cost extra.",
        metadata: { serviceKind: "dq_file_v2" } } }, quantity: 1 }],
    metadata: { serviceKind: "dq_file_v2", carrierId, driverId, orderId: orderRef.id },
    success_url: `${base}/dq-file-setup?checkout=success&driverId=${driverId}`,
    cancel_url: `${base}/dq-file-setup?checkout=cancel&driverId=${driverId}`,
  }, { idempotencyKey: `dq_file_v2_${orderRef.id}_${generation}` });
  if (!session.url || !session.id.startsWith(stripeModeForProject(projectId()).sessionPrefix))
    throw new HttpsError("internal", "Checkout payment mode does not match this site.");
  await orderRef.set({ carrierId, driverId, driverName: String(driver.data()?.name || "Driver"),
    companyName: String(carrier.data()?.companyName || "Company"),
    contactEmail: String(request.auth?.token.email || ""),
    contactPhone: String(carrier.data()?.phoneNumber || ""), status: "checkout_open",
    amountCents: 9900, generation, checkoutSessionId: session.id,
    updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  return { url: session.url };
});

export async function handleDqFileV2Checkout(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.serviceKind !== "dq_file_v2") return;
  const carrierId = id(session.metadata.carrierId);
  const driverId = id(session.metadata.driverId);
  const orderId = `${carrierId}_${driverId}`;
  if (session.metadata.orderId !== orderId || session.mode !== "payment" ||
      session.payment_status !== "paid" || session.amount_total !== 9900 ||
      session.client_reference_id !== carrierId)
    throw new Error("DQ-file checkout does not match the paid $99 order.");
  const orderRef = db().collection("dqFileOrdersV2").doc(orderId);
  await db().runTransaction(async tx => {
    const order = await tx.get(orderRef);
    if (["paid", "complete"].includes(String(order.data()?.status)) &&
        order.data()?.checkoutSessionId === session.id) return;
    if (order.data()?.status !== "checkout_open" || order.data()?.checkoutSessionId !== session.id ||
        order.data()?.driverId !== driverId || order.data()?.carrierId !== carrierId)
      throw new Error("DQ-file checkout was not recorded for this driver.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(orderRef, { status: "paid", paidAt: now, updatedAt: now });
    tx.create(db().collection("mail").doc(`dq_file_v2_paid_${session.id}`), {
      to: ["aaron@weheartpaperwork.com"], category: "dq_file_payment",
      message: { subject: `DQ file purchased: ${order.data()?.companyName || carrierId}`,
        text: `A customer paid $99 for a DQ file for ${order.data()?.driverName || "a driver"}. Open the owner service-plan page to review the order. Account: ${carrierId}` },
      createdAt: now,
    });
  });
}

export const completeDqFileOrderV2 = onCall({ region: "us-central1" }, async request => {
  stagingOnly();
  const actor = owner(request.auth);
  const orderId = request.data?.orderId;
  if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{3,257}$/.test(orderId))
    throw new HttpsError("invalid-argument", "Choose a valid DQ-file order.");
  const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 500) : "";
  if (note.length < 12) throw new HttpsError("invalid-argument", "Record what was prepared and how the file was delivered.");
  const orderRef = db().collection("dqFileOrdersV2").doc(orderId);
  await db().runTransaction(async tx => {
    const order = await tx.get(orderRef);
    if (order.data()?.status !== "paid")
      throw new HttpsError("failed-precondition", "Only a paid, unfinished DQ-file order can be completed.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(orderRef, { status: "complete", completionNote: note,
      completedAt: now, completedBy: actor, updatedAt: now });
  });
  return { completed: true };
});
