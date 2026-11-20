import { Timestamp } from "firebase/firestore";

export type BillingStatus =
  | "free"
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "unpaid";

export type CarrierBilling = {
  status: BillingStatus;
  trialEndsAt?: Timestamp | null;
  hasUsedTrial?: boolean;
  currentPeriodEnd?: Timestamp | null;

  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;

  activeDriverCountAtBilling?: number;
  monthlyAmountCents?: number;

  updatedAt?: Timestamp | null;
  cancelAt?: {
  toDate: () => Date;
} | null;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: {
  toDate: () => Date;
} | null;
};

export function hasBillingAccess(
  billing: CarrierBilling | null
): boolean {
  if (!billing) {
    return false;
  }

  return (
    billing.status === "free" ||
    billing.status === "trialing" ||
    billing.status === "active"
  );
}
