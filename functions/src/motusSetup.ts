import * as admin from "firebase-admin";
import { randomUUID } from "node:crypto";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import Stripe from "stripe";
import { approvedCheckoutReturnBaseUrl } from "./checkoutReturnOrigin";
import { stripeModeForProject } from "./servicePlanRelease";
import { queueOwnerEmail } from "./ownerNotifications";

const stripeKey = defineSecret("STRIPE_SECRET_KEY");
const FEE_CENTS = 4900;
const db = () => admin.firestore();
const projectId = () => String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || admin.app().options.projectId || "");
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
const validId = (value: unknown) => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value) ? value : "";
const owner = (auth?: { token: Record<string, unknown> }) => {
  if (auth?.token.ownerAdmin !== true) throw new HttpsError("permission-denied", "Owner access is required.");
};

export const createMotusSetupCheckout = onCall({ secrets: [stripeKey] }, async request => {
  const companyName = clean(request.data?.companyName, 120);
  const contactName = clean(request.data?.contactName, 120);
  const email = clean(request.data?.email, 180).toLowerCase();
  const phone = clean(request.data?.phone, 40);
  const usdot = clean(request.data?.usdot, 9);
  const issue = clean(request.data?.issue, 30);
  if (!companyName || !contactName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[\d ()-]{7,40}$/.test(phone) ||
      (usdot && !/^\d{1,9}$/.test(usdot)) || !["cannot_sign_in", "cannot_claim_usdot", "new_account", "not_sure"].includes(issue))
    throw new HttpsError("invalid-argument", "Enter your business and contact details, and tell us where you are stuck.");
  const key = stripeKey.value();
  const mode = stripeModeForProject(projectId());
  if (!key.startsWith(mode.secretPrefix)) throw new HttpsError("failed-precondition", "Payment mode does not match this site.");
  const id = randomUUID();
  const origin = approvedCheckoutReturnBaseUrl(request.data?.returnOrigin, projectId());
  const ref = db().collection("motusSetupOrders").doc(id);
  const stripe = new Stripe(key);
  await ref.create({ companyName, contactName, email, phone, usdot, issue, status: "checkout_pending",
    amountCents: FEE_CENTS, createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment", customer_email: email, client_reference_id: id,
      line_items: [{ price_data: { currency: "usd", unit_amount: FEE_CENTS,
        product_data: { name: "Motus access and USDOT claim guidance", description: "One-time private support service. Official Motus accounts are free." } }, quantity: 1 }],
      metadata: { serviceKind: "motus_setup", orderId: id },
      success_url: `${origin}/motus-setup?checkout=returned&order=${id}`,
      cancel_url: `${origin}/motus-setup?checkout=canceled`,
    }, { idempotencyKey: `motus_setup_${id}` });
    if (!session.url || !session.id.startsWith(mode.sessionPrefix) || session.livemode !== (mode.secretPrefix === "sk_live_"))
      throw new Error("Checkout opened in the wrong payment mode.");
    await ref.update({ checkoutSessionId: session.id, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    return { url: session.url };
  } catch (error) {
    await ref.update({ status: "checkout_error", updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    throw error;
  }
});

export const getMotusSetupStatus = onCall(async request => {
  const id = validId(request.data?.orderId);
  if (!id) throw new HttpsError("invalid-argument", "Invalid order.");
  const row = (await db().collection("motusSetupOrders").doc(id).get()).data();
  return { status: row?.status === "paid" || row?.status === "complete" ? row.status :
    row?.status === "refunded" || row?.status === "payment_issue" ? row.status : "pending" };
});

export const listMotusSetupOrders = onCall(async request => {
  owner(request.auth);
  const rows = await db().collection("motusSetupOrders").orderBy("createdAt", "desc").limit(100).get();
  return { orders: rows.docs.map(doc => { const row = doc.data(); return {
    id: doc.id, companyName: row.companyName, contactName: row.contactName,
    email: row.email, phone: row.phone, usdot: row.usdot, issue: row.issue,
    status: row.status, note: row.note || "",
    createdAt: row.createdAt?.toMillis?.() || null,
  }; }) };
});

export const updateMotusSetupOrder = onCall(async request => {
  owner(request.auth);
  const id = validId(request.data?.orderId);
  const status = clean(request.data?.status, 30);
  const note = clean(request.data?.note, 500);
  if (!id || !["contacted", "complete"].includes(status) || !note)
    throw new HttpsError("invalid-argument", "Choose a work status and enter a note.");
  const ref = db().collection("motusSetupOrders").doc(id);
  await db().runTransaction(async tx => {
    const row = (await tx.get(ref)).data();
    if (!row || !["paid", "contacted"].includes(row.status))
      throw new HttpsError("failed-precondition", "This order is not an open paid job.");
    tx.update(ref, { status, note, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { status };
});

export async function handleMotusSetupCheckout(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.serviceKind !== "motus_setup") return;
  const id = validId(session.metadata.orderId);
  if (!id) throw new Error("Invalid Motus order reference.");
  const ref = db().collection("motusSetupOrders").doc(id);
  const row = (await ref.get()).data();
  if (row?.status === "paid" && row.checkoutSessionId === session.id) {
    await queueOwnerEmail(db(), `motus_paid_${id}`, `Paid Motus setup help: ${row.companyName}`,
      `A customer paid $49 for Motus access and USDOT claim guidance.\n\nCompany: ${row.companyName}\nContact: ${row.contactName}\nEmail: ${row.email}\nPhone: ${row.phone}\nUSDOT: ${row.usdot || "not provided"}\nProblem: ${row.issue || "not sure"}\n\nOpen the owner Motus setup queue. Do not request passwords or identity documents.`);
    return;
  }
  if (!row || row.checkoutSessionId !== session.id || row.status !== "checkout_pending" ||
      session.client_reference_id !== id || session.payment_status !== "paid" ||
      session.mode !== "payment" || session.currency !== "usd" || session.amount_total !== FEE_CENTS ||
      session.livemode !== (stripeModeForProject(projectId()).secretPrefix === "sk_live_"))
    throw new Error("Motus setup payment did not match the order.");
  await ref.update({ status: "paid", paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || "",
    paidAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  await queueOwnerEmail(db(), `motus_paid_${id}`, `Paid Motus setup help: ${row.companyName}`,
    `A customer paid $49 for Motus access and USDOT claim guidance.\n\nCompany: ${row.companyName}\nContact: ${row.contactName}\nEmail: ${row.email}\nPhone: ${row.phone}\nUSDOT: ${row.usdot || "not provided"}\nProblem: ${row.issue || "not sure"}\n\nOpen the owner Motus setup queue. Do not request passwords or identity documents.`);
}

export async function reconcileMotusSetupRefund(charge: Stripe.Charge): Promise<void> {
  const intentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intentId || !charge.amount_refunded) return;
  const rows = await db().collection("motusSetupOrders").where("paymentIntentId", "==", intentId).limit(2).get();
  for (const row of rows.docs) await row.ref.update({ status: charge.amount_refunded >= charge.amount ? "refunded" : "payment_issue",
    refundedCents: charge.amount_refunded, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
}
