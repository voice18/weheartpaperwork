import * as admin from "firebase-admin";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { servicePlansEnabled } from "./servicePlanRelease";

function freePlansEnabled(): boolean {
  const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || admin.app().options.projectId;
  return servicePlansEnabled(String(project || ""), process.env.SERVICE_PLANS_V2_ENABLED);
}

/** Production requires an explicit release flag; existing paid accounts never change automatically. */
export const activateFreeTracking = onCall({ region: "us-central1" }, async request => {
  if (!freePlansEnabled())
    throw new HttpsError("failed-precondition", "Free tracking is not available yet.");
  const id = request.auth?.uid;
  if (!id) throw new HttpsError("unauthenticated", "Sign in to continue.");
  const db = admin.firestore();
  const carrierRef = db.collection("carriers").doc(id);
  const quoteRef = db.collection("managedServiceQuotes").doc(id);
  const requestRef = db.collection("managedServiceRequests").doc(id);
  const participationRef = db.collection("referralFreeParticipation").doc(id);
  await db.runTransaction(async tx => {
    const [carrier, quote, serviceRequest, participation] = await Promise.all([
      tx.get(carrierRef), tx.get(quoteRef), tx.get(requestRef), tx.get(participationRef),
    ]);
    if (!carrier.exists || carrier.data()?.deletingAccount === true ||
        carrier.data()?.onboardingComplete !== true ||
        carrier.data()?.businessUseConfirmed !== true)
      throw new HttpsError("failed-precondition", "Finish your company setup first.");
    const billing = carrier.data()?.billing;
    if (billing?.status === "free") {
      if (!participation.exists) tx.create(participationRef, { carrierId: id,
        startedAt: billing.freeStartedAt || admin.firestore.FieldValue.serverTimestamp() });
      return;
    }
    if (billing?.status || billing?.stripeSubscriptionId || billing?.hasUsedTrial)
      throw new HttpsError("failed-precondition", "This account has billing history. Contact support to move it to Free without changing an existing subscription.");
    if (["quoted", "accepted", "paid_awaiting_start", "active"].includes(String(quote.data()?.status)) ||
        ["quoted", "accepted", "paid_awaiting_start", "active"].includes(String(serviceRequest.data()?.status)))
      throw new HttpsError("failed-precondition", "Finish or withdraw your paid quote before choosing Free.");
    tx.update(carrierRef, {
      billing: { status: "free", monthlyAmountCents: 0,
        freeStartedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp() },
    });
    if (!participation.exists) tx.create(participationRef, { carrierId: id,
      startedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { status: "free" };
});
