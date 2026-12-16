import * as admin from "firebase-admin";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import Stripe from "stripe";
import { approvedCheckoutReturnBaseUrl } from "./checkoutReturnOrigin";
import { stripeModeForProject } from "./servicePlanRelease";
import { queueOwnerEmail } from "./ownerNotifications";
import { ucrOfficialFeeCents } from "./ucrPricing";

const db = () => admin.firestore();
const stripeKey = defineSecret("STRIPE_SECRET_KEY");
const SERVICE_CENTS = 2900;
const projectId = () => String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || admin.app().options.projectId || "");
const orderRef = (carrierId: string, year: number) => db().collection("ucrOrders").doc(`${carrierId}_${year}`);
const requiredUser = (auth?: { uid: string }) => {
  if (!auth) throw new HttpsError("unauthenticated", "Sign in to continue.");
  return auth.uid;
};
const requiredOwner = (auth?: { uid: string; token: Record<string, unknown> }) => {
  if (!auth || auth.token.ownerAdmin !== true) throw new HttpsError("permission-denied", "Owner access is required.");
  return auth.uid;
};
function rejectUnavailableUcrService(): void {
  throw new HttpsError("failed-precondition", "We Heart Paperwork is not accepting UCR filing requests or payments. Register directly through the official UCR site.");
}
const cleanDot = (value: unknown) => {
  const dot = String(value || "").replace(/^USDOT\s*/i, "").trim();
  if (!/^\d{1,9}$/.test(dot) || Number(dot) === 0)
    throw new HttpsError("invalid-argument", "Enter a valid USDOT number.");
  return dot;
};
const cleanYear = (value: unknown) => {
  const year = Number(value);
  if (year !== 2027) throw new HttpsError("invalid-argument", "Only 2027 UCR requests are open here.");
  return year;
};
const cleanCarrier = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new HttpsError("invalid-argument", "Choose a valid company.");
  return value;
};
const visibleOrder = (row: FirebaseFirestore.DocumentData | undefined) => row ? ({
  year: row.year, usdot: row.usdot, companyName: row.companyName, status: row.status,
  entityType: row.entityType || "",
  customerEntityType: row.customerEntityType || "", customerVehicleEstimate: row.customerVehicleEstimate ?? null,
  vehicleCount: row.vehicleCount ?? null, officialFeeCents: row.officialFeeCents ?? null,
  serviceFeeCents: row.serviceFeeCents ?? null, totalCents: row.totalCents ?? null,
  actionNeeded: row.actionNeeded || "", confirmationNumber: row.confirmationNumber || "",
  receiptUrl: row.receiptUrl || "", receiptDelivery: row.receiptDelivery || "",
  refundedCents: row.refundedCents || 0,
  paidAt: row.paidAt?.toMillis?.() || null,
}) : null;

export const getUcrOrder = onCall(async request => {
  const carrierId = requiredUser(request.auth);
  const year = cleanYear(request.data?.year ?? 2027);
  return { order: visibleOrder((await orderRef(carrierId, year).get()).data()) };
});

export const requestUcrFiling = onCall(async request => {
  rejectUnavailableUcrService();
  const carrierId = requiredUser(request.auth);
  const year = cleanYear(request.data?.year ?? 2027);
  const usdot = cleanDot(request.data?.usdot);
  const customerEntityType = String(request.data?.entityType || "");
  if (!["carrier", "broker_leasing", "not_sure"].includes(customerEntityType))
    throw new HttpsError("invalid-argument", "Choose your company's UCR business type.");
  const estimateInput = request.data?.vehicleEstimate;
  const customerVehicleEstimate = estimateInput === "" || estimateInput === null || estimateInput === undefined
    ? null : Number(estimateInput);
  if (customerVehicleEstimate !== null && (!Number.isSafeInteger(customerVehicleEstimate) || customerVehicleEstimate < 0 || customerVehicleEstimate > 1000000))
    throw new HttpsError("invalid-argument", "Enter a whole-number vehicle estimate or leave it blank.");
  const carrier = await db().collection("carriers").doc(carrierId).get();
  if (!carrier.exists) throw new HttpsError("failed-precondition", "Finish your company account first.");
  const ref = orderRef(carrierId, year);
  await db().runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.exists && !["closed", "already_registered", "not_required"].includes(String(current.data()?.status))) {
      if (current.data()?.usdot !== usdot) throw new HttpsError("already-exists", "A UCR request for this year is already open. Contact us to correct its USDOT number.");
      return;
    }
    tx.set(ref, { carrierId, year, usdot, customerEntityType, customerVehicleEstimate,
      companyName: String(carrier.data()?.companyName || "Company"),
      contactEmail: request.auth?.token.email || "", status: "review", createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  await queueOwnerEmail(db(), `ucr_review_${ref.id}`, `UCR filing review: ${String(carrier.data()?.companyName || "Company")}`,
    `Review the 2027 UCR request in the owner UCR queue. USDOT ${usdot}. Account ${carrierId}. Do not take payment until eligibility, prior registration, and fee bracket are verified.`);
  return { order: visibleOrder((await ref.get()).data()) };
});

export const listUcrOrders = onCall(async request => {
  requiredOwner(request.auth);
  const rows = await db().collection("ucrOrders").orderBy("updatedAt", "desc").limit(100).get();
  return { orders: rows.docs.map(doc => ({ id: doc.id, carrierId: String(doc.data().carrierId),
    contactEmail: doc.data().contactEmail || "", ...visibleOrder(doc.data()) })) };
});

export const reviewUcrOrder = onCall(async request => {
  const actor = requiredOwner(request.auth);
  const carrierId = cleanCarrier(request.data?.carrierId);
  const year = cleanYear(request.data?.year);
  const outcome = String(request.data?.outcome || "");
  const ref = orderRef(carrierId, year);
  if (!["quote", "already_registered", "not_required", "needs_information"].includes(outcome))
    throw new HttpsError("invalid-argument", "Choose a review outcome.");
  const rawCount = request.data?.vehicleCount;
  const vehicleCount = rawCount === "" || rawCount === null || rawCount === undefined ? NaN : Number(rawCount);
  const entityType = String(request.data?.entityType || "");
  const verificationSource = String(request.data?.verificationSource || "").trim().slice(0, 300);
  const actionNeeded = String(request.data?.actionNeeded || "").trim().slice(0, 500);
  if (outcome !== "needs_information" && verificationSource.length < 8)
    throw new HttpsError("invalid-argument", "Record where you verified UCR eligibility and registration status.");
  if (outcome === "quote" && entityType !== "broker_leasing" && (!Number.isSafeInteger(vehicleCount) || vehicleCount < 0))
    throw new HttpsError("invalid-argument", "Enter the verified UCR vehicle count.");
  if (outcome === "quote" && !["carrier", "broker_leasing"].includes(entityType))
    throw new HttpsError("invalid-argument", "Choose the verified UCR entity type.");
  if (outcome === "needs_information" && !actionNeeded)
    throw new HttpsError("invalid-argument", "Say exactly what the customer needs to provide.");
  await db().runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const row = snapshot.data();
    if (!row || !["review", "needs_information", "quoted", "already_registered", "not_required"].includes(row.status))
      throw new HttpsError("failed-precondition", "This request cannot be reviewed at its current stage.");
    if (row.checkoutSessionId)
      throw new HttpsError("failed-precondition", "Checkout has opened for this quote. Contact the customer before changing it.");
    const verifiedCount = entityType === "broker_leasing" ? 0 : vehicleCount;
    const fee = outcome === "quote" ? ucrOfficialFeeCents(year, verifiedCount, entityType as "carrier" | "broker_leasing") : null;
    tx.update(ref, { status: outcome === "quote" ? "quoted" : outcome,
      vehicleCount: outcome === "quote" ? verifiedCount : null,
      entityType: outcome === "quote" ? entityType : null,
      officialFeeCents: outcome === "quote" ? fee : null,
      serviceFeeCents: outcome === "quote" ? SERVICE_CENTS : null,
      totalCents: outcome === "quote" ? Number(fee) + SERVICE_CENTS : null,
      actionNeeded: outcome === "needs_information" ? actionNeeded : "",
      verificationSource,
      reviewedBy: actor, reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { order: visibleOrder((await ref.get()).data()) };
});

export const createUcrCheckout = onCall({ secrets: [stripeKey] }, async request => {
  rejectUnavailableUcrService();
  const carrierId = requiredUser(request.auth);
  const year = cleanYear(request.data?.year);
  // Keep live filing checkout closed until WHP's provider account and filing workflow are confirmed.
  if (projectId() !== "weheartpaperwork-staging" && process.env.UCR_LIVE_CHECKOUT_ENABLED !== "true")
    throw new HttpsError("failed-precondition", "Online UCR filing payment is not open yet. Your request is saved; we will contact you.");
  const key = stripeKey.value();
  if (!key.startsWith(stripeModeForProject(projectId()).secretPrefix))
    throw new HttpsError("failed-precondition", "Payment mode does not match this site.");
  const ref = orderRef(carrierId, year);
  const snapshot = await ref.get();
  const row = snapshot.data();
  if (!row || row.status !== "quoted" || !Number.isSafeInteger(row.totalCents) ||
      row.totalCents !== row.officialFeeCents + row.serviceFeeCents)
    throw new HttpsError("failed-precondition", "The reviewed UCR quote is not ready for payment.");
  if (request.data?.authorized !== true)
    throw new HttpsError("failed-precondition", "Authorize We Heart Paperwork to file this UCR registration before checkout.");
  const signer = String(request.data?.signer || "").trim().slice(0, 120);
  if (signer.length < 2) throw new HttpsError("invalid-argument", "Enter the name of the person authorizing the filing.");
  const stripe = new Stripe(key);
  if (row.checkoutSessionId) {
    const prior = await stripe.checkout.sessions.retrieve(row.checkoutSessionId);
    if (prior.status === "open" && prior.url) return { url: prior.url };
    if (prior.status === "complete")
      throw new HttpsError("failed-precondition", "Payment has already been submitted. Refresh your request status; do not pay again.");
  }
  const base = approvedCheckoutReturnBaseUrl(request.data?.origin, projectId());
  const session = await stripe.checkout.sessions.create({ mode: "payment", payment_method_types: ["card"],
    client_reference_id: ref.id, metadata: { serviceKind: "ucr_filing", carrierId, year: String(year), usdot: row.usdot },
    line_items: [
      { quantity: 1, price_data: { currency: "usd", unit_amount: row.officialFeeCents,
        product_data: { name: `${year} official UCR fee · paid by WHP when filed` } } },
      { quantity: 1, price_data: { currency: "usd", unit_amount: row.serviceFeeCents,
        product_data: { name: "We Heart Paperwork filing service" } } },
    ],
    success_url: `${base}/ucr-service?checkout=returned`, cancel_url: `${base}/ucr-service?checkout=canceled`,
  }, { idempotencyKey: `ucr_filing_${ref.id}_${row.reviewedAt?.toMillis?.() || 0}_${row.checkoutSessionId || "first"}` });
  if (!session.url || session.livemode !== (key.startsWith("sk_live_")))
    throw new HttpsError("internal", "Checkout did not open in the expected payment mode.");
  await ref.update({ authorizedBy: signer, authorizedAt: admin.firestore.FieldValue.serverTimestamp(),
    checkoutSessionId: session.id, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  return { url: session.url };
});

export async function handleUcrCheckout(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.serviceKind !== "ucr_filing") return;
  const carrierId = cleanCarrier(session.metadata.carrierId);
  const year = cleanYear(session.metadata.year);
  const ref = orderRef(carrierId, year);
  await db().runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const row = snapshot.data();
    if (row?.status === "paid" && row.checkoutSessionId === session.id) return;
    if (!row || row.checkoutSessionId !== session.id || row.status !== "quoted" ||
        row.usdot !== session.metadata?.usdot || session.payment_status !== "paid" ||
        session.mode !== "payment" || session.currency !== "usd" ||
        session.amount_total !== row.totalCents || session.client_reference_id !== ref.id ||
        session.livemode !== (stripeModeForProject(projectId()).secretPrefix === "sk_live_"))
      throw new Error("UCR payment does not match the authorized quote.");
    tx.update(ref, { status: "paid", paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || "",
      paidAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.create(db().collection("mail").doc(`ucr_paid_${session.id}`), {
      to: ["aaron@weheartpaperwork.com"], category: "ucr_payment",
      message: { subject: `Paid UCR filing: ${row.companyName || carrierId}`,
        text: `A 2027 UCR filing was paid. File it manually through the official provider portal. USDOT ${row.usdot}. Account ${carrierId}. Open the owner UCR queue.` },
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
}

export async function reconcileUcrRefund(charge: Stripe.Charge): Promise<void> {
  const intentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intentId || charge.amount_refunded <= 0) return;
  const rows = await db().collection("ucrOrders").where("paymentIntentId", "==", intentId).limit(2).get();
  for (const row of rows.docs) {
    await db().runTransaction(async tx => {
      const snapshot = await tx.get(row.ref);
      const data = snapshot.data();
      if (!data || data.paymentIntentId !== intentId) return;
      const fullRefund = charge.amount_refunded >= charge.amount;
      tx.update(row.ref, { refundedCents: charge.amount_refunded,
        status: data.status === "registered" ? "registered" : fullRefund ? "refunded" : "payment_issue",
        updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
  }
}

export const reopenRefundedUcrOrder = onCall({ secrets: [stripeKey] }, async request => {
  const actor = requiredOwner(request.auth);
  const carrierId = cleanCarrier(request.data?.carrierId);
  const year = cleanYear(request.data?.year);
  const ref = orderRef(carrierId, year);
  const row = (await ref.get()).data();
  if (row?.status !== "refunded" || !row.paymentIntentId)
    throw new HttpsError("failed-precondition", "Only a fully refunded open filing can be reopened.");
  const key = stripeKey.value();
  if (!key.startsWith(stripeModeForProject(projectId()).secretPrefix))
    throw new HttpsError("failed-precondition", "Payment mode does not match this site.");
  const stripe = new Stripe(key);
  const intent = await stripe.paymentIntents.retrieve(row.paymentIntentId);
  const chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id;
  if (!chargeId) throw new HttpsError("failed-precondition", "The original charge cannot be verified.");
  const charge = await stripe.charges.retrieve(chargeId);
  if (charge.amount_refunded < charge.amount)
    throw new HttpsError("failed-precondition", "Wait for the full refund before reopening the request.");
  await db().runTransaction(async tx => {
    const latest = await tx.get(ref);
    if (latest.data()?.status !== "refunded" || latest.data()?.paymentIntentId !== row.paymentIntentId)
      throw new HttpsError("aborted", "This order changed. Refresh first.");
    tx.update(ref, { status: "review", checkoutSessionId: admin.firestore.FieldValue.delete(),
      paymentIntentId: admin.firestore.FieldValue.delete(), authorizedAt: admin.firestore.FieldValue.delete(),
      authorizedBy: admin.firestore.FieldValue.delete(), officialFeeCents: null, serviceFeeCents: null,
      totalCents: null, refundedCents: charge.amount_refunded, reopenedBy: actor,
      updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { order: visibleOrder((await ref.get()).data()) };
});

export const updateUcrFilingStatus = onCall(async request => {
  const actor = requiredOwner(request.auth);
  const carrierId = cleanCarrier(request.data?.carrierId);
  const year = cleanYear(request.data?.year);
  const status = String(request.data?.status || "");
  const actionNeeded = String(request.data?.actionNeeded || "").trim().slice(0, 500);
  if (!["filing", "paid_action_needed"].includes(status))
    throw new HttpsError("invalid-argument", "Choose filing in progress or action needed.");
  if (status === "paid_action_needed" && !actionNeeded)
    throw new HttpsError("invalid-argument", "Say exactly what is needed from the customer.");
  const ref = orderRef(carrierId, year);
  await db().runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    if (!["paid", "filing", "paid_action_needed"].includes(String(snapshot.data()?.status)))
      throw new HttpsError("failed-precondition", "This filing is not a paid open task.");
    tx.update(ref, { status, actionNeeded: status === "paid_action_needed" ? actionNeeded : "",
      updatedBy: actor, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { order: visibleOrder((await ref.get()).data()) };
});

export const completeUcrFiling = onCall({ secrets: [stripeKey] }, async request => {
  const actor = requiredOwner(request.auth);
  const carrierId = cleanCarrier(request.data?.carrierId);
  const year = cleanYear(request.data?.year);
  const confirmationNumber = String(request.data?.confirmationNumber || "").trim().slice(0, 120);
  const receiptUrl = String(request.data?.receiptUrl || "").trim().slice(0, 500);
  const receiptDelivery = String(request.data?.receiptDelivery || "").trim().slice(0, 200);
  if (!receiptUrl && receiptDelivery.length < 8)
    throw new HttpsError("invalid-argument", "Provide the official receipt link or note how you delivered the official receipt to the customer.");
  if (request.data?.verified !== true || cleanDot(request.data?.receiptUsdot) !==
      cleanDot((await orderRef(carrierId, year).get()).data()?.usdot) || Number(request.data?.receiptYear) !== year)
    throw new HttpsError("failed-precondition", "Verify the official receipt's USDOT number and year against this order.");
  if (confirmationNumber.length < 3) throw new HttpsError("invalid-argument", "Enter the official UCR confirmation number.");
  if (receiptUrl && !/^https:\/\/(?:[a-z0-9-]+\.)?ucr\.gov\//i.test(receiptUrl))
    throw new HttpsError("invalid-argument", "Use an official ucr.gov receipt link, or leave it blank.");
  const ref = orderRef(carrierId, year);
  const current = (await ref.get()).data();
  if (!current || !["paid", "filing"].includes(current.status) ||
      typeof current.paymentIntentId !== "string" || !current.paymentIntentId)
    throw new HttpsError("failed-precondition", "The paid UCR order is not ready to close.");
  const key = stripeKey.value();
  if (!key.startsWith(stripeModeForProject(projectId()).secretPrefix))
    throw new HttpsError("failed-precondition", "Payment mode does not match this site.");
  const stripe = new Stripe(key);
  const intent = await stripe.paymentIntents.retrieve(current.paymentIntentId);
  const chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id;
  if (intent.status !== "succeeded" || intent.amount !== current.totalCents || !chargeId)
    throw new HttpsError("failed-precondition", "The UCR payment is not settled at the quoted amount.");
  const charge = await stripe.charges.retrieve(chargeId);
  if (charge.refunded || charge.amount_refunded > 0)
    throw new HttpsError("failed-precondition", "This UCR payment was refunded. Resolve billing before marking the filing complete.");
  const complianceRef = db().collection("carriers").doc(carrierId).collection("compliance").doc("ucr");
  const historyRef = db().collection("carriers").doc(carrierId).collection("complianceRecords")
    .doc("ucr").collection("history").doc(`ucr_filing_${year}`);
  await db().runTransaction(async tx => {
    const [snapshot, compliance] = await Promise.all([tx.get(ref), tx.get(complianceRef)]);
    if (!["paid", "filing"].includes(String(snapshot.data()?.status)))
      throw new HttpsError("failed-precondition", "A confirmed paid filing is required before recording completion.");
    const now = admin.firestore.FieldValue.serverTimestamp();
    tx.update(ref, { status: "registered", confirmationNumber, receiptUrl, receiptDelivery,
      completedBy: actor, completedAt: now, updatedAt: now });
    tx.set(complianceRef, { applicable: true, previousDueDate: `${year - 1}-12-31`,
      dueDate: `${year}-12-31`, completed: false, completedDate: null, completedAt: null,
      lastUpdated: now, notified30: false, notified90: false }, { merge: true });
    tx.create(historyRef, { recordType: "completion", requirementId: "ucr", carrierId,
      completionDate: new Date().toISOString().slice(0, 10), completedAt: now,
      completedByUserId: actor, completedByName: request.auth?.token.email || "We Heart Paperwork",
      previousDueDate: compliance.data()?.dueDate || `${year - 1}-12-31`,
      previousEnteredDate: compliance.data()?.enteredDate || null,
      nextDueDate: `${year}-12-31`, note: `Official ${year} UCR filing confirmation ${confirmationNumber}`,
      file: null, source: "company", createdAt: now });
  });
  return { order: visibleOrder((await ref.get()).data()) };
});
