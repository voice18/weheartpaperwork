import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { FleetVehicle } from "./FleetPanel";
import Form2290Editor from "./Form2290Editor";
import { form2290NextAction, form2290Period, form2290PeriodsToShow, form2290State } from "../../lib/form2290";
import { fmtDate, localDateString } from "../../lib/requirements";
import { saveForm2290 } from "../../lib/saveForm2290";
import { doc, runTransaction } from "firebase/firestore";
import { auth, db } from "../../lib/firebase";
import { Annual2290Record, annual2290Period } from "../../lib/annual2290";

export default function Form2290CompanyCard({ vehicles, goFleet, annualReview }: {
  vehicles: FleetVehicle[]; goFleet: () => void; annualReview: Annual2290Record | null;
}) {
  const today = localDateString();
  const period = form2290Period(today);
  const annualPeriod = annual2290Period(today);
  const reviewed = annualReview?.reviewedPeriods?.[annualPeriod];
  const [annualBusy, setAnnualBusy] = useState(false);
  const [annualError, setAnnualError] = useState("");
  const saveAnnual = async (action: "enable" | "disable" | "review" | "reopen") => {
    const uid = auth.currentUser?.uid;
    if (!uid || annualBusy) return;
    setAnnualBusy(true); setAnnualError("");
    try {
      const ref = doc(db, "carriers", uid, "compliance", "form2290Annual");
      await runTransaction(db, async tx => {
        const snap = await tx.get(ref);
        const value = (snap.data() || {}) as Annual2290Record;
        const reviewedPeriods = { ...(value.reviewedPeriods || {}) };
        if (action === "review") reviewedPeriods[annualPeriod] = { reviewedOn: today };
        if (action === "reopen") delete reviewedPeriods[annualPeriod];
        tx.set(ref, { enabled: action === "enable" ? true : action === "disable" ? false : value.enabled === true,
          reviewedPeriods, lastUpdated: new Date() }, { merge: true });
      });
    } catch (error: any) { setAnnualError(error?.message || "Could not save this review. Try again."); }
    finally { setAnnualBusy(false); }
  };
  const trucks = vehicles.filter(vehicle => vehicle.status !== "inactive" && vehicle.type === "truck");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = trucks.flatMap(truck => form2290PeriodsToShow(truck, today).map(year => ({
    truck, year, state: form2290State(truck, year, today),
  })));
  const needsFiling = rows.filter(row => row.state.kind === "filing_needed" || row.state.kind === "overdue").length;
  const recorded = rows.filter(row => row.state.kind === "filed").length;
  const review = rows.filter(row => row.state.kind === "needs_review" || row.state.kind === "proof_needed").length;
  return <View style={{ backgroundColor: "#FFFFFF", borderRadius: 12, borderWidth: 1,
    borderColor: "#E2E0D8", padding: 15, marginBottom: 10 }}>
    <Text style={{ color: "#1A1915", fontSize: 17, fontWeight: "800" }}>Form 2290 · truck tax</Text>
    <Text style={{ color: "#706E68", marginTop: 5, lineHeight: 20 }}>
      {trucks.length === 0 ? "No active trucks added yet." :
        `${needsFiling} to file · ${recorded} filed · ${review} need answers`}
    </Text>
    <Text style={{ color: "#706E68", marginTop: 4, lineHeight: 18, fontSize: 12 }}>
      Review each truck for the July {period}–June {Number(period) + 1} tax year. Earlier unfinished filings stay here.
    </Text>
    <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EEECE5" }}>
      <Text style={{ fontWeight: "700", color: "#1A1915" }}>Optional annual Form 2290 review reminder</Text>
      <Text style={{ color: "#706E68", marginTop: 4, lineHeight: 19 }}>
        Get an August 15 reminder to check July-use trucks. This is our review date, not an IRS deadline. Works without a Fleet list.
      </Text>
      {annualReview?.enabled === true ? <>
        <Text style={{ color: "#706E68", marginTop: 5 }}>
          {reviewed ? `Review recorded ${fmtDate(reviewed.reviewedOn)} for ${annualPeriod}–${Number(annualPeriod) + 1}.` :
            `Check July-use trucks for ${annualPeriod}–${Number(annualPeriod) + 1}. Review each truck below for its filing deadline.`}
        </Text>
        <Pressable disabled={annualBusy} onPress={() => void saveAnnual(reviewed ? "reopen" : "review")} style={{ marginTop: 8 }}>
          <Text style={{ color: "#27500A", fontWeight: "700" }}>{reviewed ? "Reopen annual review ›" : "Mark annual review done ›"}</Text>
        </Pressable>
        <Pressable disabled={annualBusy} onPress={() => void saveAnnual("disable")} style={{ marginTop: 8 }}>
          <Text style={{ color: "#706E68" }}>Turn off annual reminder</Text>
        </Pressable>
      </> : <Pressable disabled={annualBusy} onPress={() => void saveAnnual("enable")} style={{ marginTop: 8 }}>
        <Text style={{ color: "#27500A", fontWeight: "700" }}>Turn on annual reminder ›</Text>
      </Pressable>}
      {!!annualError && <Text style={{ color: "#9C2F24", marginTop: 4 }}>{annualError}</Text>}
    </View>
    {trucks.length === 0 && <Pressable onPress={goFleet} style={{ marginTop: 10 }}>
      <Text style={{ color: "#27500A", fontWeight: "700" }}>Add a truck in Fleet ›</Text>
    </Pressable>}
    {rows.map(({ truck, year, state }) => <View key={`${truck.id}:${year}`} style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EEECE5" }}>
      <Text style={{ fontWeight: "700", color: "#1A1915" }}>Truck {truck.unitNumber || "—"} · VIN ending {truck.vin?.slice(-6) || "—"} · {year}–{Number(year) + 1}</Text>
      <Text style={{ color: state.kind === "overdue" ? "#9C2F24" : "#706E68", marginTop: 4 }}>
        {state.label}{state.due ? ` · Due ${fmtDate(state.due)}` : ""}
      </Text>
      <Text style={{ color: "#706E68", fontSize: 12, lineHeight: 18, marginTop: 4 }}>
        {form2290NextAction(state.kind, state.label)}
      </Text>
      <Pressable onPress={() => setOpenId(current => current === `${truck.id}:${year}` ? null : `${truck.id}:${year}`)} style={{ marginTop: 8 }}>
        <Text style={{ color: "#27500A", fontWeight: "700" }}>{openId === `${truck.id}:${year}` ? "Close review" : "Update this truck ›"}</Text>
      </Pressable>
      {openId === `${truck.id}:${year}` && <Form2290Editor truck={truck} period={year}
        onSave={(value, selectedYear) => saveForm2290(truck.id, value, selectedYear)} />}
    </View>)}
  </View>;
}
