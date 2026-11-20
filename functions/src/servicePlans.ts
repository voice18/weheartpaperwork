/** Rates for the next service-plan model. Existing Stripe subscriptions keep their quoted prices. */
export const SERVICE_SETUP_CENTS = 9900;
export const DQ_FILE_SETUP_CENTS = 9900;

export type ServicePlan = "free" | "assisted" | "managed";
export type DriverBand = "0-1" | "2-3" | "4-6" | "7-10" | "custom";

export const SERVICE_RATES_CENTS: Record<"assisted" | "managed", Record<Exclude<DriverBand, "custom">, number>> = {
  assisted: { "0-1": 1900, "2-3": 2900, "4-6": 4900, "7-10": 6900 },
  managed: { "0-1": 4800, "2-3": 6900, "4-6": 9900, "7-10": 13000 },
};

export function driverBand(activeDrivers: number): DriverBand {
  if (!Number.isSafeInteger(activeDrivers) || activeDrivers < 0) {
    throw new Error("Active driver count must be a nonnegative whole number.");
  }
  if (activeDrivers <= 1) return "0-1";
  if (activeDrivers <= 3) return "2-3";
  if (activeDrivers <= 6) return "4-6";
  if (activeDrivers <= 10) return "7-10";
  return "custom";
}

/** Confirm the quote includes the current dashboard roster plus each newly listed driver. */
export function quotedDriverCount(existing: number, listed: number, expected: number): number {
  if (![existing, listed, expected].every(value => Number.isSafeInteger(value) && value >= 0) ||
      expected !== existing + listed)
    throw new Error("Your driver list changed. Refresh the page and request a new quote.");
  return expected;
}

export type ServicePrice = {
  plan: ServicePlan;
  band: DriverBand;
  monthlyCents: number;
  setupCents: number;
  dqFileCents: number;
  firstPaymentCents: number;
  customRate: boolean;
};

/**
 * One account setup is charged at most once across Free, Assisted, and Managed.
 * Free customers may elect setup; paid plans require setup unless already paid or waived.
 * A custom monthly rate must come from an owner-approved written quote.
 */
export function servicePrice(input: {
  plan: ServicePlan;
  activeDrivers: number;
  setupAlreadyPaid: boolean;
  optionalFreeSetup?: boolean;
  customMonthlyCents?: number;
  dqFiles?: number;
}): ServicePrice {
  const { plan, setupAlreadyPaid } = input;
  const band = driverBand(input.activeDrivers);
  const dqFiles = input.dqFiles ?? 0;
  if (!Number.isSafeInteger(dqFiles) || dqFiles < 0 || dqFiles > input.activeDrivers) {
    throw new Error("DQ-file count must be between zero and the active driver count.");
  }
  if (plan === "free" && input.customMonthlyCents != null) {
    throw new Error("Free tracking cannot include a recurring custom rate.");
  }
  if (input.customMonthlyCents != null &&
      (!Number.isSafeInteger(input.customMonthlyCents) || input.customMonthlyCents <= 0)) {
    throw new Error("Custom monthly rate must be a positive whole number of cents.");
  }
  if (band === "custom" && plan !== "free" && input.customMonthlyCents == null) {
    throw new Error("More than ten drivers requires a written custom quote.");
  }
  const monthlyCents = plan === "free" ? 0 :
    (input.customMonthlyCents ?? SERVICE_RATES_CENTS[plan][band as Exclude<DriverBand, "custom">]);
  const setupCents = !setupAlreadyPaid &&
    (plan !== "free" || input.optionalFreeSetup === true) ? SERVICE_SETUP_CENTS : 0;
  const dqFileCents = dqFiles * DQ_FILE_SETUP_CENTS;
  return { plan, band, monthlyCents, setupCents, dqFileCents,
    firstPaymentCents: monthlyCents + setupCents + dqFileCents,
    customRate: input.customMonthlyCents != null };
}
