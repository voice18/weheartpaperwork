/** One Form 2290 review per truck and July–June tax period. */
export type Form2290Review = {
  weight: "unknown" | "below_55000" | "at_least_55000";
  taxableGrossWeightLbs?: number;
  use: "unknown" | "not_used" | "used";
  vehicleSituation?: "unknown" | "already_july" | "added_this_year" | "owned_used_later";
  firstUseMonth?: string;
  verifiedDueDate?: string;
  filing: "unknown" | "not_filed" | "filed_paid" | "filed_suspended";
  suspensionMileage?: "unknown" | "within_limit" | "exceeded";
  filedOn?: string;
  proofReference?: string;
  reviewedVin?: string;
};

export type Form2290Truck = {
  id: string;
  type: string;
  status?: string;
  unitNumber?: string;
  vin?: string;
  form2290Periods?: Record<string, Form2290Review>;
};

export function form2290Period(date: string): string {
  const year = Number(date.slice(0, 4));
  return String(Number(date.slice(5, 7)) >= 7 ? year : year - 1);
}

export function form2290Review(truck: Form2290Truck, period: string): Form2290Review {
  return truck.form2290Periods?.[period] ?? { weight: "unknown", use: "unknown", filing: "unknown" };
}

/** Recurring work follows the owner's reviewed unit roster. One-time setup
 * covers the account's active trucks without creating recurring coverage. */
export function form2290InOwnerScope(vehicleId: string, managedVehicleIds: unknown, setupOnly = false): boolean {
  return setupOnly || !Array.isArray(managedVehicleIds) || managedVehicleIds.includes(vehicleId);
}

export function form2290PeriodsToShow(truck: Form2290Truck, today: string): string[] {
  const current = form2290Period(today);
  const prior = Object.keys(truck.form2290Periods || {}).filter(period => {
    if (!/^\d{4}$/.test(period) || period >= current) return false;
    const state = form2290State(truck, period, today);
    return !["filed", "not_applicable", "not_used"].includes(state.kind);
  }).sort();
  return [...prior, current];
}

// Published IRS tables take precedence over the calculated fallback below.
const DUE_2025: Record<string, string> = {
  "2025-07": "2025-09-02", "2025-08": "2025-09-30",
  "2025-09": "2025-10-31", "2025-10": "2025-12-01",
  "2025-11": "2025-12-31", "2025-12": "2026-02-02",
  "2026-01": "2026-03-02", "2026-02": "2026-03-31",
  "2026-03": "2026-04-30", "2026-04": "2026-06-01",
  "2026-05": "2026-06-30", "2026-06": "2026-07-31",
};
const DUE_2026: Record<string, string> = {
  "2026-07": "2026-08-31", "2026-08": "2026-09-30",
  "2026-09": "2026-11-02", "2026-10": "2026-11-30",
  "2026-11": "2026-12-31", "2026-12": "2027-02-01",
  "2027-01": "2027-03-01", "2027-02": "2027-03-31",
  "2027-03": "2027-04-30", "2027-04": "2027-06-01",
  "2027-05": "2027-06-30", "2027-06": "2027-08-02",
};

export function form2290PublishedDue(period: string, firstUseMonth?: string): string | null {
  if (!firstUseMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(firstUseMonth) ||
      form2290Period(`${firstUseMonth}-01`) !== period) return null;
  return period === "2025" ? DUE_2025[firstUseMonth] ?? null
    : period === "2026" ? DUE_2026[firstUseMonth] ?? null : null;
}

/** A conservative default until the IRS publishes the tax-period table.
 * The IRS normally uses the last day of the month after first use, moving
 * weekend dates to Monday. A legal holiday can move it later, so callers must
 * describe this as calculated rather than IRS-confirmed.
 */
export function form2290Due(period: string, firstUseMonth?: string): string | null {
  if (!firstUseMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(firstUseMonth) ||
      form2290Period(`${firstUseMonth}-01`) !== period) return null;
  const published = form2290PublishedDue(period, firstUseMonth);
  if (published) return published;
  const [year, month] = firstUseMonth.split("-").map(Number);
  const due = new Date(Date.UTC(year, month + 1, 0));
  while (due.getUTCDay() === 0 || due.getUTCDay() === 6)
    due.setUTCDate(due.getUTCDate() + 1);
  return due.toISOString().slice(0, 10);
}

function validDate(value?: string): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function form2290State(truck: Form2290Truck, period: string, today: string) {
  const review = form2290Review(truck, period);
  if (review.taxableGrossWeightLbs && review.weight !== "unknown" &&
      (review.taxableGrossWeightLbs >= 55000) !== (review.weight === "at_least_55000"))
    return { label: "Check taxable weight", due: null, kind: "needs_review" as const };
  if (review.weight === "below_55000") return { label: "Below filing weight", due: null, kind: "not_applicable" as const };
  if (review.weight !== "at_least_55000") return { label: "Confirm taxable weight", due: null, kind: "needs_review" as const };
  if (review.use === "not_used") return { label: "Not used on a public road yet", due: null, kind: "not_used" as const };
  if (review.use !== "used" || !review.firstUseMonth)
    return { label: "Confirm first-use month", due: null, kind: "needs_review" as const };
  if (form2290Period(`${review.firstUseMonth}-01`) !== period)
    return { label: "Check first-use month", due: null, kind: "needs_review" as const };
  if (review.firstUseMonth > today.slice(0, 7))
    return { label: "First-use month is in the future", due: null, kind: "needs_review" as const };
  if (review.vehicleSituation === "already_july" && review.firstUseMonth !== `${period}-07` ||
      review.vehicleSituation === "owned_used_later" && review.firstUseMonth === `${period}-07`)
    return { label: "Check truck situation and first-use month", due: null, kind: "needs_review" as const };
  if (review.filing === "filed_paid" || review.filing === "filed_suspended") {
    if (review.filing === "filed_suspended" && review.suspensionMileage === "exceeded")
      return { label: "Mileage limit exceeded · review additional tax filing", due: null,
        kind: "needs_review" as const };
    if (review.filing === "filed_suspended" && review.suspensionMileage !== "within_limit")
      return { label: "Check suspended-vehicle mileage", due: null, kind: "needs_review" as const };
    if (!validDate(review.filedOn))
      return { label: "Confirm filing date", due: null, kind: "needs_review" as const };
    if (review.filedOn > today)
      return { label: "Check future filing date", due: null, kind: "needs_review" as const };
    if (!truck.vin?.trim())
      return { label: "Enter truck VIN to verify Schedule 1", due: null, kind: "needs_review" as const };
    if (review.reviewedVin?.toUpperCase() !== (truck.vin || "").toUpperCase())
      return { label: "Verify VIN on Schedule 1", due: null, kind: "needs_review" as const };
    return review.proofReference?.trim()
      ? { label: "Schedule 1 recorded", due: null, kind: "filed" as const }
      : { label: "Filed · proof needed", due: null, kind: "proof_needed" as const };
  }
  const due = validDate(review.verifiedDueDate) ? review.verifiedDueDate
    : form2290Due(period, review.firstUseMonth);
  if (!due) return { label: "Verify IRS filing deadline", due: null, kind: "needs_review" as const };
  if (review.filing !== "not_filed") return {
    label: due < today ? "Confirm filing · due date passed" : "Confirm whether filed",
    due, kind: "needs_review" as const,
  };
  const calculated = !validDate(review.verifiedDueDate) && !form2290PublishedDue(period, review.firstUseMonth);
  return due < today
    ? { label: calculated ? "Filing may be overdue · calculated date" : "Filing overdue", due, kind: "overdue" as const }
    : { label: calculated ? "Filing needed · calculated date" : "Filing needed", due, kind: "filing_needed" as const };
}

/** A known due date stays actionable even when the carrier has not confirmed filing. */
export function form2290Countdown(state: ReturnType<typeof form2290State>):
  { due: string; action: "file" | "confirm" } | null {
  if (!state.due) return null;
  if (state.kind === "filing_needed" || state.kind === "overdue")
    return { due: state.due, action: "file" };
  if (state.kind === "needs_review")
    return { due: state.due, action: "confirm" };
  return null;
}

export function form2290NextAction(kind: ReturnType<typeof form2290State>["kind"], label = ""): string {
  switch (kind) {
    case "not_applicable": return "Update this if the truck's taxable weight changes.";
    case "not_used": return "Update this when the truck first uses a public road.";
    case "filed": return "Keep the stamped Schedule 1. Review this truck again next tax year.";
    case "proof_needed": return "Add the location of this truck's stamped Schedule 1.";
    case "filing_needed": return label.includes("calculated date")
      ? "Confirm this date with the IRS, then file and save the stamped Schedule 1."
      : "File by the date shown, then save the stamped Schedule 1.";
    case "overdue": return label.includes("calculated date")
      ? "Confirm the IRS date. If overdue, file promptly and save Schedule 1."
      : "File promptly, then save the stamped Schedule 1.";
    default:
      if (label.startsWith("Mileage limit exceeded"))
        return "Check the IRS additional-tax rule for exceeded mileage. Record the follow-up filing.";
      if (label.includes("VIN"))
        return "Compare this VIN with stamped Schedule 1, then update this record.";
      return "Check the unanswered details below, then update this record.";
  }
}
