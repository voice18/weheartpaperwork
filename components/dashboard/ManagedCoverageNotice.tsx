import { StyleSheet, Text, View } from "react-native";
import { MANAGED_PRICING } from "../../lib/managedPricing";

export type ManagedCoverage = {
  status?: "draft" | "active" | "paused";
  effectiveDate?: string | null;
  areas?: { company?: boolean; drivers?: boolean; fleet?: boolean };
  managedUnitIds?: { driverIds?: string[]; vehicleIds?: string[] };
  servicePlanVersion?: number;
  serviceLevel?: "assisted" | "managed";
};
type Area = "company" | "drivers" | "fleet";
const LABEL: Record<Area, string> = { company: "Company", drivers: "Driver", fleet: "Fleet" };

export default function ManagedCoverageNotice({
  coverage, area, unmanagedCount = 0, activeDriverCount = 0, activeVehicleCount = 0,
}: { coverage: ManagedCoverage | null; area?: Area; unmanagedCount?: number;
  activeDriverCount?: number; activeVehicleCount?: number }) {
  if (!coverage) return null;
  const active = coverage.status === "active";
  const assisted = coverage.servicePlanVersion === 2 && coverage.serviceLevel === "assisted";
  const noDrivers = coverage.managedUnitIds?.driverIds?.length === 0 ||
    (coverage.servicePlanVersion === 2 && !coverage.managedUnitIds && activeDriverCount === 0);
  const noVehicles = coverage.managedUnitIds?.vehicleIds?.length === 0 ||
    (coverage.servicePlanVersion === 2 && !coverage.managedUnitIds && activeVehicleCount === 0);
  if (area) {
    const managed = active && coverage.areas?.[area] === true;
    const awaitingUnits = managed && (area === "drivers" ? noDrivers : area === "fleet" ? noVehicles : false);
    return <View style={[styles.card, managed ? styles.managed : styles.self]}>
      <Text style={styles.title}>{LABEL[area]} · {awaitingUnits ? "No units enrolled yet" : managed ? assisted ? "Assisted by We Heart Paperwork" : "Managed with We Heart Paperwork" : "Self-managed"}</Text>
      <Text style={styles.body}>{awaitingUnits
        ? coverage.servicePlanVersion === 2
          ? `No ${area === "drivers" ? "drivers" : "trucks or trailers"} are enrolled in managed support yet. App reminders remain available. We will review newly added units before taking responsibility for them. Your driver count sets the monthly tier; trucks and trailers do not change it.`
          : `No ${area === "drivers" ? "drivers" : "trucks or trailers"} are enrolled in managed support yet. App reminders remain available. If you add a unit, we will contact you to confirm the added ${area === "drivers" ? `$${MANAGED_PRICING.driverMonthly} per driver` : "$1 per truck or trailer"} monthly managed charge before taking responsibility for it.`
        : managed
        ? assisted
          ? "We watch the dates you enter, send instructions, and follow up. You maintain records, complete filings and inspections, and confirm completion."
          : "We monitor the listed deadlines, send instructions, and follow up. You complete filings, payments, reviews, and inspections, then confirm they are done. Custom Company items are included only after we verify and accept their due dates."
        : "Your app reminders remain available. Personal follow-up from We Heart Paperwork is not active for this tab."}</Text>
      {managed && unmanagedCount > 0 && <Text style={styles.body}>{unmanagedCount} newly added {area === "drivers" ? "driver" : "vehicle"}{unmanagedCount === 1 ? " is" : "s are"} tracked in your app but not included in managed support. {coverage.servicePlanVersion === 2
        ? "We will review the new unit before taking responsibility. A driver-count tier change applies to the next bill; trucks and trailers do not change the tier."
        : `We will contact you before adding a managed charge or taking responsibility for ${unmanagedCount === 1 ? "this unit" : "these units"}.`}</Text>}
    </View>;
  }
  const areas = (["company", "drivers", "fleet"] as Area[])
    .map(key => LABEL[key] + ": " + (active && coverage.areas?.[key]
      ? key === "drivers" && noDrivers || key === "fleet" && noVehicles
        ? "no units enrolled yet" : assisted ? "assisted by us" : "managed with us"
      : "self-managed"));
  return <View style={styles.card}>
    <Text style={styles.title}>Your tracking coverage{active && coverage.effectiveDate ? " · since " + coverage.effectiveDate : ""}</Text>
    <Text style={styles.body}>{active ? areas.join("   ·   ") : "Managed service is not active. Your app tracking remains available."}</Text>
  </View>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: "#F5F7F0", borderColor: "#CFD8C2", borderWidth: 1,
    borderRadius: 12, padding: 14, marginBottom: 15 },
  managed: { backgroundColor: "#EDF5E6" },
  self: { backgroundColor: "#F6F5F1", borderColor: "#DDDAD0" },
  title: { color: "#27500A", fontSize: 15, fontWeight: "800" },
  body: { color: "#4F5149", fontSize: 13, lineHeight: 19, marginTop: 5 },
});
