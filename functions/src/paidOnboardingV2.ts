import * as admin from "firebase-admin";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { servicePlansEnabled } from "./servicePlanRelease";

type Mode = "setup" | "assisted" | "managed";
type Status = "yes" | "no" | "unsure" | "na" | "";
const companyKeys = ["mcs150", "form2290", "fmcsaPortal", "ucr", "iftaLicense",
  "iftaReturn", "irp", "insurance", "consortium", "boc3"] as const;
const dateKeys = ["insurance", "irp", "consortium"] as const;
const db = () => admin.firestore();
const projectId = () => String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT ||
  admin.app().options.projectId || "");
const value = (input: unknown, max = 300): string => {
  if (typeof input !== "string" || input.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input))
    throw new HttpsError("invalid-argument", "Review the information you entered.");
  return input.trim();
};
const choice = (input: unknown, allowed: readonly string[]): string => {
  const result = value(input, 80);
  if (!allowed.includes(result)) throw new HttpsError("invalid-argument", "Choose one of the listed answers.");
  return result;
};
const date = (input: unknown): string => {
  const result = value(input, 10);
  if (!result) return "";
  const parsed = new Date(result + "T12:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== result)
    throw new HttpsError("invalid-argument", "Enter a real date or leave it blank.");
  return result;
};
const list = (input: unknown, max: number): Record<string, unknown>[] => {
  if (!Array.isArray(input) || input.length > max ||
      input.some(row => !row || typeof row !== "object" || Array.isArray(row)))
    throw new HttpsError("invalid-argument", "Review the driver or equipment list.");
  return input as Record<string, unknown>[];
};

export function validatePaidOnboarding(input: unknown, mode: Mode, dqFiles: number) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new HttpsError("invalid-argument", "Enter your setup information.");
  const row = input as Record<string, any>;
  const company = row.company && typeof row.company === "object" ? row.company : {};
  const dates = row.companyDates && typeof row.companyDates === "object" ? row.companyDates : {};
  const statuses = Object.fromEntries(companyKeys.map(key =>
    [key, choice(company[key] ?? "", ["", "yes", "no", "unsure", "na"] as Status[])]));
  const companyDates = Object.fromEntries(dateKeys.map(key => [key, date(dates[key] ?? "")]));
  const drivers = list(row.drivers ?? [], 100).map(driver => ({
    name: value(driver.name, 120), state: value(driver.state, 30),
    cdlNumber: value(driver.cdlNumber ?? "", 60),
    licenseClass: choice(driver.licenseClass ?? "", ["", "A", "B", "C", "other", "unsure"]),
    licenseExpiration: date(driver.licenseExpiration ?? ""),
    medicalExpiration: date(driver.medicalExpiration ?? ""),
    lastMvrReview: date(driver.lastMvrReview ?? ""),
    lastClearinghouseQuery: date(driver.lastClearinghouseQuery ?? ""),
  }));
  const vehicles = list(row.vehicles ?? [], 200).map(unit => ({
    type: choice(unit.type, ["truck", "trailer"]),
    unitNumber: value(unit.unitNumber, 60), vin: value(unit.vin, 30),
    registrationType: choice(unit.registrationType ?? "", ["", "irp", "other", "unsure"]),
    usesCompanyIrpDate: unit.usesCompanyIrpDate === true,
    registrationPermanent: unit.registrationPermanent === true,
    registrationExpiration: date(unit.registrationExpiration ?? ""),
    inspectionDate: date(unit.inspectionDate ?? ""),
  }));
  const dq = list(row.dq ?? [], dqFiles).map(driver => ({
    driverName: value(driver.driverName, 120), contact: value(driver.contact, 160),
    ownerOperator: choice(driver.ownerOperator ?? "unsure", ["yes", "no", "unsure"]),
    roadTest: choice(driver.roadTest ?? "unsure", ["on_file", "missing", "unsure"]),
    medicalEvidence: choice(driver.medicalEvidence ?? "unsure", ["state_record", "certificate", "missing", "unsure"]),
    specialMedical: choice(driver.specialMedical ?? "unsure", ["yes", "no", "unsure"]),
    existingFile: choice(driver.existingFile ?? "unsure", ["yes", "no", "unsure"]),
  }));
  if (drivers.some(driver => !driver.name) || vehicles.some(unit => !unit.unitNumber) ||
      dq.some(driver => !driver.driverName))
    throw new HttpsError("invalid-argument", "Name each driver and equipment unit you list.");
  if (vehicles.some(unit =>
    (unit.type === "trailer" && (unit.registrationType !== "" || unit.usesCompanyIrpDate)) ||
    (unit.registrationPermanent && (unit.type !== "trailer" || !!unit.registrationExpiration)) ||
    (unit.usesCompanyIrpDate &&
      (unit.type !== "truck" || unit.registrationType !== "irp" || !!unit.registrationExpiration))))
    throw new HttpsError("invalid-argument", "Check how each unit is registered and enter only its own renewal date.");
  return {
    recordSource: choice(row.recordSource ?? "", ["", "existing", "starting", "unsure"]),
    recordLocation: value(row.recordLocation ?? "", 500),
    company: statuses, companyDates,
    customDeadlines: value(row.customDeadlines ?? "", 1200),
    drivers, vehicles, dq,
    priority: value(row.priority ?? "", 500),
    alertChannel: mode === "assisted"
      ? choice(row.alertChannel ?? "", ["", "call", "text", "email"]) : "",
    changeReporting: mode === "managed"
      ? choice(row.changeReporting ?? "", ["", "company_tells_us", "review_connection"]) : "",
    notes: value(row.notes ?? "", 1500),
  };
}

async function purchase(carrierId: string) {
  const [carrier, quote, billing, setup] = await Promise.all([
    db().collection("carriers").doc(carrierId).get(),
    db().collection("servicePlanQuotesV2").doc(carrierId).get(),
    db().collection("servicePlanBillingV2").doc(carrierId).get(),
    db().collection("serviceSetupV2").doc(carrierId).get(),
  ]);
  if (!carrier.exists || carrier.data()?.deletingAccount === true)
    throw new HttpsError("failed-precondition", "This company account is unavailable.");
  const q = quote.data();
  const b = billing.data();
  if (["assisted", "managed"].includes(q?.plan) &&
      ["paid_setup", "active"].includes(q?.status) &&
      ["active", "trialing", "past_due"].includes(b?.status) &&
      b?.quoteId === q?.quoteId)
    return { mode: q!.plan as Mode, purchaseKey: `plan:${q!.quoteId}`,
      companyName: String(carrier.data()?.companyName || "Your company"),
      quotedDrivers: q?.intake?.drivers || [], quotedTrucks: q?.intake?.trucks || [],
      quotedTrailers: q?.intake?.trailers || [], dqFiles: Number(q?.dqFiles || 0),
      preferredPhone: String(q?.preferredPhone || ""),
      textPermission: q?.textPermission === true };
  if (setup.data()?.status === "paid" && setup.data()?.source === "free_setup_v2")
    return { mode: "setup" as Mode, purchaseKey: `setup:${setup.data()?.checkoutSessionId}`,
      companyName: String(carrier.data()?.companyName || "Your company"),
      quotedDrivers: [], quotedTrucks: [], quotedTrailers: [], dqFiles: 0,
      preferredPhone: String(carrier.data()?.phoneNumber || ""), textPermission: false };
  throw new HttpsError("failed-precondition", "Complete checkout before opening setup questions.");
}

export const getPaidOnboardingV2 = onCall({ region: "us-central1" }, async request => {
  if (!servicePlansEnabled(projectId(), process.env.SERVICE_PLANS_V2_ENABLED))
    throw new HttpsError("failed-precondition", "Setup questions are not available yet.");
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to continue.");
  const carrierId = request.data?.carrierId;
  const ownerRead = typeof carrierId === "string";
  if (ownerRead && (request.auth.token.ownerAdmin !== true ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(carrierId)))
    throw new HttpsError("permission-denied", "Owner access is required.");
  const target = ownerRead ? carrierId : request.auth.uid;
  const purchased = await purchase(target);
  const saved = await db().collection("paidOnboardingV2").doc(target).get();
  const current = saved.data()?.purchaseKey === purchased.purchaseKey ? saved.data() : null;
  return { ...purchased, answers: current?.answers || null,
    status: current?.status || "not_started", updatedAtMillis: current?.updatedAt?.toMillis?.() ?? null };
});

export const savePaidOnboardingV2 = onCall({ region: "us-central1" }, async request => {
  if (!servicePlansEnabled(projectId(), process.env.SERVICE_PLANS_V2_ENABLED))
    throw new HttpsError("failed-precondition", "Setup questions are not available yet.");
  const carrierId = request.auth?.uid;
  if (!carrierId) throw new HttpsError("unauthenticated", "Sign in to continue.");
  const purchased = await purchase(carrierId);
  const answers = validatePaidOnboarding(request.data?.answers, purchased.mode, purchased.dqFiles);
  const submit = request.data?.submit === true;
  if (submit && !answers.recordSource)
    throw new HttpsError("invalid-argument", "Tell us where your current records are, or choose Not sure.");
  if (submit && purchased.mode === "assisted" && !answers.alertChannel)
    throw new HttpsError("invalid-argument", "Choose how you prefer deadline alerts.");
  if (submit && purchased.mode === "managed" && !answers.changeReporting)
    throw new HttpsError("invalid-argument", "Tell us how you will report roster changes.");
  if (submit && answers.alertChannel === "text" && !purchased.textPermission)
    throw new HttpsError("failed-precondition", "Text alerts require your earlier text permission. Choose call or email.");
  const ref = db().collection("paidOnboardingV2").doc(carrierId);
  const now = admin.firestore.FieldValue.serverTimestamp();
  await ref.set({ carrierId, purchaseKey: purchased.purchaseKey, mode: purchased.mode,
    status: submit ? "submitted" : "draft", answers,
    updatedAt: now, ...(submit ? { submittedAt: now } : {}) }, { merge: true });
  return { status: submit ? "submitted" : "draft" };
});
