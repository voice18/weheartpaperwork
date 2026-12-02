import * as admin from "firebase-admin";
import Stripe from "stripe";
import { isManagedSubscription } from "./subscriptionKinds";

/** Append Stripe's event-time state, even when events arrive out of order.
 * Current billing state is not evidence of eligibility for an older payment. */
export async function recordReferralParticipation(db: FirebaseFirestore.Firestore, event: Stripe.Event): Promise<void> {
  if (!event.type.startsWith("customer.subscription.")) return;
  const subscription = event.data.object as Stripe.Subscription;
  if (isManagedSubscription(subscription)) return;
  let carrierId = subscription.metadata?.carrierId;
  if (!carrierId) {
    const matches = await db.collection("carriers").where("billing.stripeSubscriptionId", "==", subscription.id).limit(2).get();
    if (matches.size !== 1) return;
    carrierId = matches.docs[0].id;
  }
  const ref = db.collection("referralParticipationEvents").doc(event.id);
  await db.runTransaction(async tx => {
    if ((await tx.get(ref)).exists) return;
    tx.create(ref, { carrierId, stripeSubscriptionId: subscription.id, status: subscription.status,
      effectiveAt: admin.firestore.Timestamp.fromMillis(event.created * 1000), sourceEventId: event.id,
      recordedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
}

export async function eligibilityAt(db: FirebaseFirestore.Firestore, carrierId: string, paidAt: number,
  allowFree = false, paidFirstInvoice = false): Promise<"eligible" | "ineligible" | "unknown"> {
  const closure = (await db.collection("referralAccountClosures").doc(carrierId).get()).data();
  if (closure?.closedAt?.toMillis() <= paidAt) return "ineligible";
  // The new Free app has no Stripe subscription events. Its server-recorded
  // activation time is the evidence that the referrer had an active account.
  if (allowFree) {
    const participation = (await db.collection("referralFreeParticipation").doc(carrierId).get()).data();
    const recorded = participation?.startedAt?.toMillis?.();
    if (Number.isFinite(recorded) && recorded <= paidAt) return "eligible";
    // Existing Free accounts may predate the separate durable audit record.
    const carrier = (await db.collection("carriers").doc(carrierId).get()).data();
    const started = carrier?.billing?.freeStartedAt?.toMillis?.();
    if (Number.isFinite(started) && started <= paidAt) return "eligible";
  }
  const history = await db.collection("referralParticipationEvents").where("carrierId", "==", carrierId)
    .where("effectiveAt", "<=", admin.firestore.Timestamp.fromMillis(paidAt)).orderBy("effectiveAt", "desc").limit(500).get();
  // Stripe can mark the first subscription invoice paid before emitting the
  // subscription-created event. A paid first invoice with matching carrier
  // metadata proves the referred carrier participated at that payment time.
  if (history.empty) return paidFirstInvoice ? "eligible" : "unknown";
  if (history.size === 500) return "unknown";
  const latest = new Map<string, { time: number; status: string; ambiguous: boolean }>();
  for (const doc of history.docs) {
    const row = doc.data(), time = row.effectiveAt.toMillis();
    const prior = latest.get(row.stripeSubscriptionId);
    if (!prior || time > prior.time) latest.set(row.stripeSubscriptionId, { time, status: row.status, ambiguous: false });
    else if (time === prior.time && row.status !== prior.status) prior.ambiguous = true;
  }
  const states = [...latest.values()];
  if (states.some(row => row.ambiguous)) return "unknown";
  return states.some(row => ["active", "trialing"].includes(row.status)) ? "eligible" : "ineligible";
}
