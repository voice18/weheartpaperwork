// app/(app)/dashboard/index.tsx
// ─────────────────────────────────────────────────────────────────────────────
// Main compliance dashboard screen.
// Reads from Zustand store (which mirrors Firestore in real-time).
// This is where the dashboard component from our prototype plugs in.
// ─────────────────────────────────────────────────────────────────────────────

import {
  View, Text, TouchableOpacity,
StyleSheet, Platform, ActivityIndicator, Button, AppState,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useComplianceStore }            from "../../../store/useComplianceStore";
import {
  buildReqs,
  urgency,
  fmtDate,
  daysFrom,
  addDays,
  addYears,
} from "../../../lib/requirements";
import { useEffect, useState  }                      from "react";
import { router, useLocalSearchParams } from "expo-router";
import DashboardHeader from "../../../components/dashboard/DashboardHeader";
import IPhoneAppCard from "../../../components/IPhoneAppCard";
import ManagedCoverageNotice, { ManagedCoverage } from "../../../components/dashboard/ManagedCoverageNotice";
import { useManagedSupportAvailability } from "../../../lib/useManagedSupportAvailability";
import SignalCards from "../../../components/dashboard/SignalCards";
import RequirementRow from "../../../components/dashboard/RequirementRow";
import CompanyRequirements from "../../../components/dashboard/CompanyRequirements";
import Form2290CompanyCard from "../../../components/dashboard/Form2290CompanyCard";
import { Annual2290Record, annual2290ReminderDate } from "../../../lib/annual2290";
import { form2290Countdown, form2290PeriodsToShow, form2290State } from "../../../lib/form2290";
import { localDateString } from "../../../lib/requirements";
import CustomRequirementsPanel from "../../../components/dashboard/CustomRequirementsPanel";
import DriversPanel from "../../../components/dashboard/DriversPanel";
import FleetPanel, {
  vehicleDeadlineItems,
} from "../../../components/dashboard/FleetPanel";
import type { FleetVehicle } from "../../../components/dashboard/FleetPanel";
import {
  collection,
  onSnapshot,
  doc,
  query, orderBy, limit,
} from "firebase/firestore";
import { auth, db } from "../../../lib/firebase";



export default function DashboardScreen() {
  const managedAvailable = useManagedSupportAvailability();
  const insets = useSafeAreaInsets();
  const [, setCalendarDay] = useState(() => new Date().toDateString());

  useEffect(() => {
    const refreshCalendarDay = () => {
      setCalendarDay(new Date().toDateString());
    };
    const interval = setInterval(refreshCalendarDay, 60_000);
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") refreshCalendarDay();
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  const params = useLocalSearchParams<{
  alertType?: string;
  itemIds?: string;
}>();

  const {
  compliance,
  usdotNumber,
  loading,
  saveDate,
  markComplete,
  markIncomplete,
  setUsdot,
  setApplicable,
} = useComplianceStore();

  const [filter, setFilter] = useState<"od"|"sn"|"up"|"info"|null>(null);
  const [tab, setTab] =
  useState<"overview" | "company" | "drivers" | "fleet">("overview");
  useEffect(() => {
    if (params.alertType || params.itemIds) {
      setTab("overview");
      setFilter(null);
    }
  }, [params.alertType, params.itemIds]);

  const [drivers, setDrivers] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [annual2290, setAnnual2290] = useState<Annual2290Record | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [accountBillingStatus, setAccountBillingStatus] = useState("");
  const [paidHelp, setPaidHelp] = useState<{ status?: string; plan?: string;
    setupStatus?: string; servicePlanVersion?: number; cancelAtPeriodEnd?: boolean } | null>(null);
  const [managedCoverage, setManagedCoverage] = useState<ManagedCoverage | null>(null);
  const [managedActivity, setManagedActivity] = useState<{ id: string; type: string; itemLabel: string; nextDueDate?: string; createdAt?: any }[]>([]);
  const [customReqs, setCustomReqs] = useState<any[]>([]);


  useEffect(() => {
  const user = auth.currentUser;
  if (!user) return;

  const carrierRef = doc(db, "carriers", user.uid);

  const unsubCarrier = onSnapshot(carrierRef, (snap) => {
    const data = snap.data();

    setCompanyName(data?.companyName || "");
    setAccountBillingStatus(data?.billing?.status || "");
  });

  const unsubPaidHelp = onSnapshot(doc(db, "managedServiceBilling", user.uid),
    snapshot => setPaidHelp(snapshot.exists() ? snapshot.data() : null),
    () => setPaidHelp(null));
  const unsubAnnual2290 = onSnapshot(doc(db, "carriers", user.uid, "compliance", "form2290Annual"),
    snapshot => setAnnual2290(snapshot.exists() ? snapshot.data() as Annual2290Record : null),
    () => setAnnual2290(null));

  const unsubManaged = onSnapshot(doc(db, "managedServiceCoverage", user.uid),
    snapshot => setManagedCoverage(snapshot.exists() ? snapshot.data() as ManagedCoverage : null),
    () => setManagedCoverage(null));
  const unsubActivity = onSnapshot(query(collection(db, "managedServiceActivity", user.uid, "events"),
    orderBy("createdAt", "desc"), limit(5)), snapshot => setManagedActivity(snapshot.docs.map(row => ({
      id: row.id, ...row.data(),
    })) as typeof managedActivity), () => setManagedActivity([]));
  const unsubCompliance =
    useComplianceStore.getState().init(user.uid);

  const driversRef = collection(
    db,
    "carriers",
    user.uid,
    "drivers"
  );

  const unsubDrivers = onSnapshot(driversRef, (snapshot) => {
    const loadedDrivers = snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...docSnap.data(),
    }));

    const activeDrivers = loadedDrivers.filter(
      (driver: any) => driver.status !== "inactive"
    );

    setDrivers(activeDrivers);
  });

  const unsubVehicles = onSnapshot(
    collection(db, "carriers", user.uid, "vehicles"),
    snapshot => setVehicles(snapshot.docs.map(item => ({
      id: item.id,
      ...item.data(),
    })) as FleetVehicle[])
  );

  return () => {
    unsubCompliance();
    unsubDrivers();
    unsubVehicles();
    unsubCarrier();
    unsubManaged();
    unsubPaidHelp();
    unsubAnnual2290();
    unsubActivity();
  };
}, []);

  if (loading) return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color="#185FA5" />
      <Text style={styles.loadingText}>Loading compliance data…</Text>
    </View>
  );

  // Form 2290 is derived from the current-period truck records below. The
  // legacy company-wide August 31 date is not a filing determination.
  const reqs = buildReqs(compliance, usdotNumber).filter(item => item.id !== "tax2290");
  
  const driverReqs = drivers.flatMap((driver: any) => [
  {
    id: `driver-${driver.id}-cdl`,
    n: `CDL expiration — ${driver.name}`,
    f: "Driver",
    due: driver.cdlExpiration || null,
    de: false,
    notes: "Driver CDL expiration date.",
    cons: "An expired CDL prevents the driver from operating a CMV that requires that CDL.",
    act: "Update CDL expiration",
    completed: false,
  },
  {
    id: `driver-${driver.id}-medical`,
    n: `Medical card — ${driver.name}`,
    f: "Driver",
    due: driver.medicalExpiration || null,
    de: false,
    notes: "Driver medical card expiration.",
    cons: "Expired medical card can disqualify the driver.",
    act: "Update medical card",
    completed: false,
  },
  {
    id: `driver-${driver.id}-mvr`,
    n: `Annual MVR — ${driver.name}`,
    f: "Driver",
    due: addYears(driver.mvrDue, 1),
    de: false,
    notes: "Annual MVR review deadline.",
    cons: "Missing annual MVR review can create DQ file violations.",
    act: "Complete annual MVR review",
    completed: false,
  },
  {
    id: `driver-${driver.id}-clearinghouse`,
    n: `Clearinghouse query — ${driver.name}`,
    f: "Driver",
    due: addDays(driver.clearinghouseDue, 365),
    de: false,
    notes: "Annual Clearinghouse query deadline.",
    cons: "Missing annual Clearinghouse query is a DOT compliance issue.",
    act: "Run Clearinghouse query",
    completed: false,
  },
]);
  const visibleDriverReqs = driverReqs.filter((r: any) => {
  const u = urgency(r);
  return u === "od" || u === "sn" || u === "up";
});

const activeCustomReqs = customReqs.filter(item => item.applicable !== false);
const allReqs = [...reqs, ...activeCustomReqs, ...visibleDriverReqs];
const vehicleReqs = vehicleDeadlineItems(vehicles).filter((r: any) => {
  const u = urgency(r);
  return u === "od" || u === "sn" || u === "up";
});
const today = localDateString();
// The optional Company reminder is a review target, separate from each truck's
// actual Form 2290 filing deadline. A late opt-in never creates a tax overdue.
const annualReviewDue = annual2290ReminderDate(annual2290, today);
const annualReviewReqs = annualReviewDue ? [{
  id: `company:form2290Annual:${annualReviewDue.slice(0, 4)}`,
  n: "Form 2290 annual filing review · July-use trucks",
  f: "Company review reminder · not an IRS filing deadline",
  due: annualReviewDue,
  completed: false,
  applicable: true,
  attentionDays: 15,
}] : [];
const form2290Reqs = vehicles.filter(vehicle => vehicle.status !== "inactive" && vehicle.type === "truck")
  .flatMap(vehicle => form2290PeriodsToShow(vehicle, today)
    .map(period => ({ vehicle, period, state: form2290State(vehicle, period, today) })))
  .flatMap(row => {
    const countdown = form2290Countdown(row.state);
    if (!countdown) return [];
    return [{ id: `vehicle:${row.vehicle.id}:2290:${row.period}`,
      n: `Truck ${row.vehicle.unitNumber || "—"} — ${countdown.action === "file" ? "File Form 2290" : "Confirm Form 2290 filing"}`,
      due: countdown.due, completed: false, applicable: true, attentionDays: 30 }];
  });
const form2290NeedsInfo = vehicles.filter(vehicle => vehicle.status !== "inactive" && vehicle.type === "truck")
  .flatMap(vehicle => form2290PeriodsToShow(vehicle, today)
    .map(period => ({ vehicle, period, state: form2290State(vehicle, period, today) })))
  .filter(row => (row.state.kind === "needs_review" || row.state.kind === "proof_needed")
    && !form2290Countdown(row.state))
  .map(row => ({ id: `vehicle:${row.vehicle.id}:2290-review:${row.period}`,
    n: `Truck ${row.vehicle.unitNumber || "—"} — Form 2290: ${row.state.label}`,
    due: null, completed: false, applicable: true }));
const allTrackedReqs = [...allReqs, ...vehicleReqs, ...annualReviewReqs, ...form2290Reqs];
  const od   = allTrackedReqs.filter(r => urgency(r) === "od");
  const sn   = allTrackedReqs.filter(r => urgency(r) === "sn");
  const up   = allTrackedReqs.filter(r => urgency(r) === "up");
  const info = form2290NeedsInfo;
  const exc  = [...od, ...sn, ...up, ...info];
  const active = filter === "od" ? od : filter === "sn" ? sn : filter === "up" ? up : filter === "info" ? info : exc;
  // Early V2 activations stored null for the unit scope. The owner queue treats
  // that as all active units; show the same scope until those accounts are migrated.
  const legacyV2Scope = managedCoverage?.status === "active" &&
    managedCoverage.servicePlanVersion === 2 && !managedCoverage.managedUnitIds;
  const managedDriverIds = managedCoverage?.status === "active"
    ? managedCoverage.managedUnitIds?.driverIds ??
      (legacyV2Scope ? drivers.filter(driver => driver.status !== "inactive").map(driver => driver.id) : [])
    : [];
  const managedVehicleIds = managedCoverage?.status === "active"
    ? managedCoverage.managedUnitIds?.vehicleIds ??
      (legacyV2Scope ? vehicles.filter(vehicle => vehicle.status !== "inactive").map(vehicle => vehicle.id) : [])
    : [];

      return (
      <KeyboardAwareScrollView
        style={styles.container}
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + 12,
            paddingBottom: insets.bottom + 40,
          },
        ]}
      >
      {/* Header */}
          <DashboardHeader
      companyName={companyName}
      usdotNumber={usdotNumber}
    />
      <IPhoneAppCard />
      <ManagedCoverageNotice coverage={managedCoverage}
        activeDriverCount={drivers.filter(driver => driver.status !== "inactive").length}
        activeVehicleCount={vehicles.filter(vehicle => vehicle.status !== "inactive").length} />
      {managedCoverage?.status === "active" && managedActivity.length > 0 &&
        <View style={{ backgroundColor: "#F5F7F0", borderRadius: 12, padding: 14, marginBottom: 15 }}>
          <Text style={{ color: "#27500A", fontWeight: "800", fontSize: 16 }}>Updates from We Heart Paperwork</Text>
          {managedActivity.map(row => <Text key={row.id} style={{ color: "#4F5149", marginTop: 8, lineHeight: 20 }}>
            {row.type === "date_updated" ? "Verified date updated" : row.type === "instructions_sent"
              ? "Instructions sent" : row.type === "waiting_on_customer" ? "Waiting on your action"
              : "Follow-up planned"} · {row.itemLabel}
            {row.type === "date_updated" && row.nextDueDate ? " · Next due " + row.nextDueDate : ""}
          </Text>)}
        </View>}
      {Platform.OS === "web" && tab === "overview" && (managedAvailable === true ||
        managedCoverage?.status === "active" || paidHelp?.servicePlanVersion === 2) && <TouchableOpacity
        onPress={() => router.push((accountBillingStatus === "free" || paidHelp?.servicePlanVersion === 2
          ? "/(app)/service-plan" : "/(app)/managed-tracking") as any)}
        style={{ backgroundColor: "#F2F7EB", borderColor: "#B8CBA7", borderWidth: 1,
          borderRadius: 12, padding: 15, marginBottom: 16 }}>
        <Text style={{ color: "#27500A", fontWeight: "800", fontSize: 16 }}>
          {paidHelp?.servicePlanVersion === 2 && paidHelp.cancelAtPeriodEnd ? "Paid help is ending at period end"
            : paidHelp?.servicePlanVersion === 2 && ["active", "trialing", "past_due"].includes(paidHelp.status || "")
              ? paidHelp.setupStatus === "complete" ? "Review your paid support" : "Your paid setup is underway"
              : managedCoverage?.status === "active" ? "Review your managed support"
                : accountBillingStatus === "free" ? "Choose your level of help" : "Want help managing your deadlines?"}
        </Text>
        <Text style={{ color: "#4F5149", marginTop: 5, lineHeight: 20 }}>
          {paidHelp?.servicePlanVersion === 2 && ["active", "trialing", "past_due"].includes(paidHelp.status || "")
            ? paidHelp.cancelAtPeriodEnd ? "Your free dashboard and records will remain available."
              : paidHelp.setupStatus === "complete"
                ? "Your shared tracking and support details are in your plan."
                : "Payment is confirmed. We are checking your records and will confirm when support starts."
            : accountBillingStatus === "free"
              ? "Your app and reminders are free. Assisted and Managed help are optional."
              : "Choose Company, Driver, or Fleet help after your app is set up. Your current tracking keeps working."}
        </Text>
        <Text style={{ color: "#27500A", fontWeight: "800", marginTop: 8 }}>
          {paidHelp?.servicePlanVersion === 2 ? "View plan status ›" : "See support options ›"}
        </Text>
      </TouchableOpacity>}

      <View style={{ flexDirection: "row", gap: 8, marginBottom: 16 }}>
 
  <TouchableOpacity
    onPress={() => setTab("overview")}
    style={{
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: tab === "overview" ? "#EAF3DE" : "#fff",
      borderWidth: 1,
      borderColor: "#D3D1C7",
    }}
  >
    <Text>Overview</Text>
  </TouchableOpacity>

  <TouchableOpacity
    onPress={() => setTab("company")}
    style={{
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: tab === "company" ? "#EAF3DE" : "#fff",
      borderWidth: 1,
      borderColor: "#D3D1C7",
    }}
  >
    <Text>Company</Text>
  </TouchableOpacity>

  <TouchableOpacity
    onPress={() => setTab("drivers")}
    style={{
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: tab === "drivers" ? "#EAF3DE" : "#fff",
      borderWidth: 1,
      borderColor: "#D3D1C7",
    }}
  >
    <Text>Drivers</Text>
  </TouchableOpacity>

  <TouchableOpacity
    onPress={() => setTab("fleet")}
    style={{
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: tab === "fleet" ? "#EAF3DE" : "#fff",
      borderWidth: 1,
      borderColor: "#D3D1C7",
    }}
  >
    <Text>Fleet</Text>
  </TouchableOpacity>
</View>

       
{tab === "overview" ? (
  <>
    <SignalCards
      overdueCount={od.length}
      soonCount={sn.length}
      upcomingCount={up.length}
      needsInfoCount={info.length}
      filter={filter}
      setFilter={setFilter}
    />

    <View
      style={{
        backgroundColor: "#FFFFFF",
        borderWidth: 1,
        borderColor: "#E5E3DA",
        borderRadius: 12,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderBottomWidth: 1,
          borderBottomColor: "#E5E3DA",
        }}
      >
        <Text
          style={{
            fontSize: 18,
            fontWeight: "700",
            color: "#1A1915",
          }}
        >
          Items needing attention
        </Text>

        <Text
          style={{
            marginTop: 4,
            fontSize: 13,
            lineHeight: 18,
            color: "#706E68",
          }}
        >
          Review the item here, then open Company, Drivers, or Fleet to update it.
        </Text>
      </View>

      {(filter ? active : exc).length === 0 ? (
        <View
          style={{
            padding: 20,
            alignItems: "center",
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: "600",
              color: "#27500A",
            }}
          >
            Nothing needs attention
          </Text>

          <Text
            style={{
              marginTop: 4,
              fontSize: 13,
              color: "#706E68",
              textAlign: "center",
            }}
          >
            Your current compliance items are outside the alert windows.
          </Text>
        </View>
      ) : (
        (filter ? active : exc).map((item, index) => {
          const isDriverItem = String(item.id).startsWith("driver-");
          const isVehicleItem = String(item.id).startsWith("vehicle:");
          const needsInfo = String(item.id).includes(":2290-review:");
          const itemUrgency = urgency(item);

          const daysRemaining =
        item.due ? daysFrom(item.due) : null;

                const statusText =
        needsInfo
          ? "Needs info"
          : itemUrgency === "od"
          ? "Overdue"
          : daysRemaining === 0
            ? "Due today"
            : itemUrgency === "sn"
              ? "Due soon"
              : "Upcoming";

          const statusColor =
            needsInfo
              ? "#6B4A16"
              : itemUrgency === "od"
              ? "#A32D2D"
              : itemUrgency === "sn"
                ? "#854F0B"
                : "#185FA5";

          const statusBackground =
            needsInfo
              ? "#F5EEE2"
              : itemUrgency === "od"
              ? "#FCEBEB"
              : itemUrgency === "sn"
                ? "#FAEEDA"
                : "#E6F1FB";

          return (
            <View
              key={String(item.id)}
              style={{
                padding: 16,
                borderBottomWidth:
                  index < (filter ? active : exc).length - 1 ? 1 : 0,
                borderBottomColor: "#E5E3DA",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 12,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "600",
                      color: "#1A1915",
                      lineHeight: 20,
                    }}
                  >
                    {item.n}
                  </Text>

                  <Text
                    style={{
                      marginTop: 3,
                      fontSize: 12,
                      color: "#706E68",
                    }}
                  >
                    {isDriverItem ? "Driver requirement" : isVehicleItem ? "Fleet requirement" : "Company requirement"}
                    {item.due ? ` · Due ${fmtDate(item.due)}` : ""}
                  </Text>
                </View>

                <View
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 12,
                    backgroundColor: statusBackground,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: statusColor,
                    }}
                  >
                    {statusText}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() =>
                  setTab(isDriverItem ? "drivers" : isVehicleItem ? "fleet" : "company")
                }
                style={{
                  alignSelf: "flex-start",
                  marginTop: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: "#D3D1C7",
                  backgroundColor: "#FFFFFF",
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: "#27500A",
                  }}
                >
                  {isDriverItem
                    ? "Review in Drivers"
                    : isVehicleItem
                      ? "Review in Fleet"
                      : "Review in Company"}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })
      )}
    </View>
  </>
) : tab === "company" ? (
  <>
      <ManagedCoverageNotice coverage={managedCoverage} area="company" />
      <CompanyRequirements
      items={reqs}
      onSave={saveDate}
      onComplete={markComplete}
      onUndo={markIncomplete}
      onSetUsdot={setUsdot}
      onSetApplicable={setApplicable}
      form2290Card={<Form2290CompanyCard vehicles={vehicles} annualReview={annual2290} goFleet={() => setTab("fleet")} />}
    />
    <CustomRequirementsPanel onItemsChange={setCustomReqs} />
  </>
) : tab === "drivers" ? (
  <>
    <ManagedCoverageNotice coverage={managedCoverage} area="drivers"
      activeDriverCount={drivers.filter(driver => driver.status !== "inactive").length}
      unmanagedCount={managedCoverage?.managedUnitIds?.driverIds
        ? drivers.filter(driver => driver.status !== "inactive" &&
          !managedCoverage.managedUnitIds!.driverIds!.includes(driver.id)).length : 0} />
    <DriversPanel managedUnitIds={managedDriverIds} />
  </>
) : (
  <>
    <ManagedCoverageNotice coverage={managedCoverage} area="fleet"
      activeVehicleCount={vehicles.filter(vehicle => vehicle.status !== "inactive").length}
      unmanagedCount={managedCoverage?.managedUnitIds?.vehicleIds
        ? vehicles.filter(vehicle => vehicle.status !== "inactive" &&
          !managedCoverage.managedUnitIds!.vehicleIds!.includes(vehicle.id)).length : 0} />
    <FleetPanel managedUnitIds={managedVehicleIds} />
  </>
)}
 </KeyboardAwareScrollView>

  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

type SignalCardProps = {
  count: number;
  label: string;
  color: string;
  bg: string;
  active: boolean;
  onPress: () => void;
};

function SignalCard({
  count,
  label,
  color,
  bg,
  active,
  onPress,
}: SignalCardProps) {
  return (
    <TouchableOpacity onPress={onPress}
      style={[styles.sigCard, { backgroundColor: bg, borderColor: active ? color : "transparent", borderWidth: active ? 1.5 : 0.5 }]}>
      <Text style={[styles.sigCount, { color }]}>{count}</Text>
      <Text style={[styles.sigLabel, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}



// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container:      { flex:1, backgroundColor:"#FAFAF8" },
  content:        { paddingHorizontal: 16, },
  center:         { flex:1, alignItems:"center", justifyContent:"center" },
  loadingText:    { marginTop:12, fontSize:14, color:"#706E68" },
  header:         { marginBottom:16 },
  title:          { fontSize:22, fontWeight:"600", color:"#1A1915" },
  subtitle:       { fontSize:13, color:"#B0AEA8", marginTop:2 },
  signalRow:      { flexDirection:"row", gap:8, marginBottom:16 },
  sigCard:        { flex:1, borderRadius:10, padding:12, alignItems:"center", borderWidth:0.5 },
  sigCount:       { fontSize:26, fontWeight:"600" },
  sigLabel:       { fontSize:11, fontWeight:"500", marginTop:2 },
  allClear:       { backgroundColor:"#F1EFF8", borderRadius:10, padding:20, alignItems:"center" },
  allClearTitle:  { fontSize:16, fontWeight:"600", color:"#1A1915" },
  allClearSub:    { fontSize:13, color:"#706E68", marginTop:4 },
  list:           { gap:1, borderRadius:10, overflow:"hidden", borderWidth:0.5, borderColor:"#E0DDD5" },
  row:            { backgroundColor:"#fff" },
  rowHeader:      { flexDirection:"row", alignItems:"flex-start", padding:12, gap:12 },
  rowLeft:        { flex:1 },
  rowName:        { fontSize:13, fontWeight:"500", color:"#1A1915", lineHeight:18 },
  rowMeta:        { fontSize:12, color:"#8A8880", marginTop:2 },
  badge:          { paddingHorizontal:9, paddingVertical:3, borderRadius:10 },
  badgeText:      { fontSize:12, fontWeight:"500" },
  detail:         { paddingHorizontal:12, paddingBottom:14, borderTopWidth:0.5, borderColor:"#F0EDE6" },
  detailNotes:    { fontSize:12, color:"#706E68", lineHeight:18, paddingVertical:8 },
  detailRow:      { flexDirection:"row", justifyContent:"space-between", paddingVertical:5 },
  detailLabel:    { fontSize:12, color:"#706E68" },
  detailValue:    { fontSize:12, fontWeight:"500", color:"#1A1915" },
  consequence:    { backgroundColor:"#FCEBEB", borderRadius:6, padding:10, marginVertical:8 },
  consequenceText:{ fontSize:12, color:"#791F1F", lineHeight:17 },
  completeBtn:    { backgroundColor:"#EAF3DE", borderRadius:6, padding:10, alignItems:"center", marginTop:4 },
  completeBtnText:{ fontSize:13, fontWeight:"500", color:"#27500A" },
  undoBtn:        { padding:8, alignItems:"center" },
  undoBtnText:    { fontSize:12, color:"#3B6D11", textDecorationLine:"underline" },
    
});
