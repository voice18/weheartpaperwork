/** 2027 UCR fees in cents: FMCSA final rule, 91 FR 56063 (Sept. 1, 2026), 49 CFR 367.50. */
export function ucrOfficialFeeCents(year: number, vehicles: number, entityType: "carrier" | "broker_leasing"): number {
  if (year !== 2027 || !Number.isSafeInteger(vehicles) || vehicles < 0)
    throw new Error("Confirm the registration year and vehicle bracket before quoting UCR.");
  if (entityType === "broker_leasing") return 5500;
  if (entityType !== "carrier") throw new Error("Confirm the UCR entity type before quoting.");
  if (vehicles <= 2) return 5500;
  if (vehicles <= 5) return 16700;
  if (vehicles <= 20) return 33300;
  if (vehicles <= 100) return 116300;
  if (vehicles <= 1000) return 554800;
  return 5416500;
}
