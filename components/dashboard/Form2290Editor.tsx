import { useEffect, useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";
import { fmtDate, localDateString } from "../../lib/requirements";
import { Form2290Review, Form2290Truck, form2290Due, form2290NextAction, form2290Period, form2290PublishedDue, form2290Review, form2290State } from "../../lib/form2290";
import { formatDateInput, inputToIso, isoToInput } from "../../lib/dateUtils";

const currentGuide = "https://www.irs.gov/instructions/i2290";
const border = "#D3D1C7";
function Choice<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 7 }}>
    {options.map(([option, label]) => <Pressable key={option} onPress={() => onChange(option)}
      accessibilityRole="radio" accessibilityState={{ selected: value === option }}
      style={{ paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1, borderRadius: 8,
        borderColor: value === option ? "#27500A" : border, backgroundColor: value === option ? "#EAF3DE" : "#FFFFFF" }}>
      <Text style={{ color: "#27500A", fontWeight: value === option ? "700" : "400" }}>{label}</Text>
    </Pressable>)}
  </View>;
}
const labelStyle = { color: "#1A1915", fontWeight: "700" as const, marginTop: 14 };
const helpStyle = { color: "#706E68", fontSize: 12, lineHeight: 18, marginTop: 4 };
const inputStyle = { borderWidth: 1, borderColor: border, borderRadius: 8, backgroundColor: "#FFFFFF",
  paddingHorizontal: 10, paddingVertical: 8, marginTop: 7, color: "#1A1915" };

export default function Form2290Editor({ truck, onSave, disabled = false, readOnly = false, period: selectedPeriod }: {
  truck: Form2290Truck;
  onSave: (review: Form2290Review, period: string) => Promise<void>;
  disabled?: boolean;
  readOnly?: boolean;
  period?: string;
}) {
  const currentTaxPeriod = form2290Period(localDateString());
  const [viewPeriod, setViewPeriod] = useState(selectedPeriod || currentTaxPeriod);
  const period = viewPeriod;
  const julyMonth = `${period}-07`;
  const currentMonth = localDateString().slice(0, 7);
  const stored = form2290Review(truck, period);
  const [draft, setDraft] = useState<Form2290Review>(stored);
  const [weightInput, setWeightInput] = useState(stored.taxableGrossWeightLbs?.toString() || "");
  const [filedOnInput, setFiledOnInput] = useState(isoToInput(stored.filedOn || ""));
  const [verifiedDueInput, setVerifiedDueInput] = useState(isoToInput(stored.verifiedDueDate || ""));
  const [saving, setSaving] = useState(false);
  const [filingTouched, setFilingTouched] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => { setViewPeriod(selectedPeriod || currentTaxPeriod); }, [selectedPeriod, currentTaxPeriod]);
  useEffect(() => {
    setDraft(stored);
    setWeightInput(stored.taxableGrossWeightLbs?.toString() || "");
    setFiledOnInput(isoToInput(stored.filedOn || ""));
    setVerifiedDueInput(isoToInput(stored.verifiedDueDate || ""));
    setFilingTouched(false);
  }, [truck.id, period, JSON.stringify(stored)]);
  const state = form2290State(truck, period, localDateString());
  const change = (update: Partial<Form2290Review>) => setDraft(previous => ({ ...previous, ...update }));
  const save = async () => {
    const weight = weightInput.trim() ? Number(weightInput.replaceAll(",", "")) : undefined;
    if (weight !== undefined && (!Number.isInteger(weight) || weight <= 0)) {
      setMessage("Enter a whole number of pounds, or choose Not sure."); return;
    }
    if (draft.weight === "at_least_55000" && weight !== undefined && weight < 55000 ||
      draft.weight === "below_55000" && weight !== undefined && weight >= 55000) {
      setMessage("The weight and selection disagree. Check the IRS taxable gross weight before saving."); return;
    }
    if (draft.weight === "at_least_55000" && draft.use === "used" && draft.firstUseMonth &&
      (!/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.firstUseMonth) ||
        form2290Period(`${draft.firstUseMonth}-01`) !== period ||
        draft.firstUseMonth > currentMonth ||
        draft.vehicleSituation === "already_july" && draft.firstUseMonth !== julyMonth ||
        draft.vehicleSituation === "owned_used_later" && draft.firstUseMonth === julyMonth)) {
      setMessage("Check the truck situation and first-use month for this tax year."); return;
    }
    if (draft.weight === "at_least_55000" && draft.use === "used" &&
      draft.filing?.startsWith("filed_") && !draft.firstUseMonth) {
      setMessage("Choose the first-use month before recording this filing."); return;
    }
    const filedOn = inputToIso(filedOnInput);
    const verifiedDueDate = inputToIso(verifiedDueInput);
    if (verifiedDueInput.trim() && !verifiedDueDate) {
      setMessage("Enter a valid IRS due date (MM-DD-YYYY), or clear the field."); return;
    }
    if (draft.weight === "at_least_55000" && draft.use === "used" && draft.firstUseMonth &&
      !draft.filing?.startsWith("filed_") && !form2290Due(period, draft.firstUseMonth) && !verifiedDueDate) {
      setMessage("Enter the deadline confirmed from the current IRS instructions."); return;
    }
    if (draft.weight === "at_least_55000" && draft.use === "used" &&
      (draft.filing === "filed_paid" || draft.filing === "filed_suspended") && !filedOn) {
      setMessage("Enter the filing date, or choose Not sure until you can confirm it."); return;
    }
    if (draft.filing?.startsWith("filed_") && (!truck.vin?.trim() || (filedOn && filedOn > localDateString()))) {
      setMessage(!truck.vin?.trim() ? "Enter this truck’s VIN before recording its Schedule 1." : "The filing date cannot be in the future."); return;
    }
    if (draft.filing?.startsWith("filed_") && stored.reviewedVin &&
      stored.reviewedVin !== truck.vin && !filingTouched) {
      setMessage("The VIN changed. Check the stamped Schedule 1, then choose the filing answer again."); return;
    }
    try {
      setSaving(true); setMessage("");
      const qualifies = draft.weight === "at_least_55000" && draft.use === "used";
      const filed = qualifies && draft.filing?.startsWith("filed_");
      await onSave({ ...draft, use: draft.weight === "at_least_55000" ? draft.use : "unknown",
        filing: qualifies ? draft.filing : "unknown",
        vehicleSituation: qualifies ? draft.vehicleSituation : "unknown",
        firstUseMonth: qualifies ? draft.firstUseMonth : undefined,
        filedOn: filed ? filedOn || undefined : undefined,
        proofReference: filed ? draft.proofReference : undefined,
        verifiedDueDate: qualifies ? verifiedDueDate || undefined : undefined,
        taxableGrossWeightLbs: weight,
        reviewedVin: filed ? truck.vin : undefined }, period);
      setMessage("Saved. Company and Fleet now show the same answer.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save. Try again.");
    } finally { setSaving(false); }
  };
  if (readOnly) return <View style={{ padding: 13, backgroundColor: "#FAFBF8", borderRadius: 10,
    borderWidth: 1, borderColor: "#DCE5D3", marginTop: 12 }}>
    <Text style={{ color: "#1A1915", fontSize: 15, fontWeight: "800" }}>Form 2290 · {period}–{Number(period) + 1}</Text>
    <Text style={helpStyle}>Assisted Tracking: the customer maintains this truck's Form 2290 answers. Review the record here, then use the work-log buttons below to record instructions or follow-up.</Text>
    <Text style={labelStyle}>{state.label}{state.due ? ` · ${fmtDate(state.due)}` : ""}</Text>
    <Text style={helpStyle}>Review the customer's answers below. If anything is missing or incorrect, send them instructions to update their truck's Form 2290 record, then log your follow-up here.</Text>
    <Text style={helpStyle}>Taxable weight: {stored.weight === "at_least_55000" ? "55,000 lb or more" : stored.weight === "below_55000" ? "Below 55,000 lb" : "Not confirmed"}{stored.taxableGrossWeightLbs ? ` · ${stored.taxableGrossWeightLbs.toLocaleString()} lb entered` : ""}</Text>
    <Text style={helpStyle}>Public-road use: {stored.use === "used" ? "Yes" : stored.use === "not_used" ? "Not yet" : "Not confirmed"}</Text>
    <Text style={helpStyle}>First-use month: {stored.firstUseMonth || "Not confirmed"}</Text>
    <Text style={helpStyle}>Filing: {stored.filing === "filed_paid" ? "Filed · tax paid" : stored.filing === "filed_suspended" ? "Filed · tax suspended" : stored.filing === "not_filed" ? "Not filed" : "Not confirmed"}</Text>
    {stored.filing === "filed_suspended" && <Text style={helpStyle}>Suspension mileage: {stored.suspensionMileage === "within_limit" ? "Within limit" : stored.suspensionMileage === "exceeded" ? "Exceeded limit" : "Not confirmed"}</Text>}
    {stored.verifiedDueDate && <Text style={helpStyle}>IRS-confirmed due date: {fmtDate(stored.verifiedDueDate)}</Text>}
    {stored.filedOn && <Text style={helpStyle}>Filed on: {fmtDate(stored.filedOn)}</Text>}
    {stored.proofReference && <Text style={helpStyle}>Schedule 1 location: {stored.proofReference}</Text>}
    <Pressable onPress={() => void Linking.openURL(period === currentTaxPeriod
      ? currentGuide : `https://www.irs.gov/pub/irs-prior/i2290--${period}.pdf`)} style={{ marginTop: 12 }}>
      <Text style={{ color: "#27500A", textDecorationLine: "underline" }}>Read IRS Form 2290 instructions for this year ›</Text>
    </Pressable>
  </View>;
  return <View style={{ padding: 13, backgroundColor: "#FAFBF8", borderRadius: 10,
    borderWidth: 1, borderColor: "#DCE5D3", marginTop: 12 }}>
    <Text style={{ color: "#1A1915", fontSize: 15, fontWeight: "800" }}>Form 2290 · {period}–{Number(period) + 1}</Text>
    <Text style={helpStyle}>Truck {truck.unitNumber || "—"} · VIN {truck.vin || "—"}. Answers apply to this tax year only.</Text>
    {period === currentTaxPeriod && Number(period) > 2025 && <Pressable
      onPress={() => setViewPeriod(String(Number(period) - 1))} style={{ marginTop: 10 }}>
      <Text style={{ color: "#27500A", fontWeight: "700", textDecorationLine: "underline" }}>
        Added or first driven before July {period}? Review July {Number(period) - 1}–June {period} ›
      </Text>
    </Pressable>}
    {period !== currentTaxPeriod && <Pressable onPress={() => setViewPeriod(currentTaxPeriod)} style={{ marginTop: 10 }}>
      <Text style={{ color: "#27500A", fontWeight: "700", textDecorationLine: "underline" }}>
        Back to July {currentTaxPeriod}–June {Number(currentTaxPeriod) + 1} ›
      </Text>
    </Pressable>}
    <Text style={{ marginTop: 9, fontWeight: "700", color: state.kind === "overdue" ? "#9C2F24" : "#27500A" }}>
      {state.label}{state.due ? ` · Due ${fmtDate(state.due)}` : ""}
    </Text>
    <Text style={helpStyle}>{form2290NextAction(state.kind, state.label)}</Text>
    <Text style={labelStyle}>Is the taxable gross weight at least 55,000 pounds?</Text>
    <Text style={helpStyle}>Include the usual trailer and load. Truck GVWR alone may differ.</Text>
    <TextInput style={inputStyle} value={weightInput} onChangeText={setWeightInput}
      keyboardType="numeric" placeholder="Taxable gross weight in pounds (if known)" accessibilityLabel="Taxable gross weight in pounds" />
    <Choice value={draft.weight || "unknown"} options={[["at_least_55000", "55,000 lb or more"],
      ["below_55000", "Below 55,000 lb"], ["unknown", "Not sure"]]}
      onChange={weight => {
        const pounds = Number(weightInput.replaceAll(",", ""));
        if (weightInput && weight !== "unknown" &&
          ((weight === "below_55000") !== (pounds < 55000))) setWeightInput("");
        change(weight === "at_least_55000" ? { weight }
          : { weight, use: "unknown", vehicleSituation: "unknown", firstUseMonth: undefined, filing: "unknown",
            filedOn: undefined, proofReference: undefined, reviewedVin: undefined });
      }} />
    {draft.weight === "at_least_55000" && <>
      <Text style={labelStyle}>Has your company used this truck on a public road in this tax year?</Text>
      <Text style={helpStyle}>Driving it home after purchase can count. The deadline follows first road use.</Text>
      <Choice value={draft.use || "unknown"} options={[["used", "Yes"], ["not_used", "Not yet"],
        ["unknown", "Not sure"]]} onChange={use => change(use === "used" ? { use }
          : { use, vehicleSituation: "unknown", firstUseMonth: undefined, filing: "unknown", filedOn: undefined,
            proofReference: undefined, reviewedVin: undefined })} />
      {draft.use === "used" && <>
        <Text style={labelStyle}>Which situation fits this truck for this tax year?</Text>
        <Text style={helpStyle}>Tax year: July {period}–June {Number(period) + 1}. Ownership age does not set the deadline.</Text>
        <Choice value={draft.vehicleSituation || "unknown"} options={[
          ["already_july", "Already in our fleet and driven in July"],
          ["added_this_year", `Added to our fleet since July ${period}`],
          ["owned_used_later", "Already owned, but first driven after July"],
          ["unknown", "Not sure"],
        ]} onChange={vehicleSituation => {
          if (vehicleSituation !== draft.vehicleSituation) {
            setFiledOnInput(""); setFilingTouched(false); setVerifiedDueInput("");
            change({ vehicleSituation, firstUseMonth: vehicleSituation === "already_july" ? julyMonth : undefined,
              filing: "unknown", filedOn: undefined, proofReference: undefined,
              verifiedDueDate: undefined, reviewedVin: undefined });
          }
        }} />
        {draft.vehicleSituation === "already_july" &&
          <Text style={helpStyle}>July use is generally due August 31. Check this year's IRS date.</Text>}
        {(draft.vehicleSituation === "added_this_year" || draft.vehicleSituation === "owned_used_later") && <>
          <Text style={labelStyle}>When did your company first drive this truck on a public road in this tax year?</Text>
          <Text style={helpStyle}>Include a drive home after purchase. This month sets the filing deadline.</Text>
          <Choice value={draft.firstUseMonth || ""} options={Array.from({ length: draft.vehicleSituation === "added_this_year" ? 12 : 11 }, (_, index) => {
            const offset = index + (draft.vehicleSituation === "added_this_year" ? 0 : 1);
            const month = (offset + 6) % 12 + 1;
            const year = Number(period) + (offset >= 6 ? 1 : 0);
            const iso = `${year}-${String(month).padStart(2, "0")}`;
            return [iso, new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" })] as [string, string];
          }).filter(([iso]) => iso <= currentMonth)} onChange={firstUseMonth => {
            if (firstUseMonth !== draft.firstUseMonth) {
              setFiledOnInput(""); setFilingTouched(false); setVerifiedDueInput("");
              change({ firstUseMonth, filing: "unknown", filedOn: undefined,
                proofReference: undefined, verifiedDueDate: undefined, reviewedVin: undefined });
            }
          }} />
        </>}
        {!draft.vehicleSituation && draft.firstUseMonth &&
          <Text style={helpStyle}>Earlier review recorded {draft.firstUseMonth} as first use. Choose the situation above to update it.</Text>}
        {!form2290PublishedDue(period, draft.firstUseMonth) && draft.firstUseMonth && <>
          <Text style={helpStyle}>Estimated deadline: {fmtDate(form2290Due(period, draft.firstUseMonth) || "")}. Check the IRS date for holiday changes.</Text>
          <Text style={labelStyle}>IRS-confirmed deadline, if different</Text>
          <TextInput style={inputStyle} value={verifiedDueInput}
            onChangeText={value => setVerifiedDueInput(formatDateInput(value))}
            placeholder="MM-DD-YYYY" accessibilityLabel="IRS confirmed Form 2290 deadline" />
          <Text style={helpStyle}>Leave blank to use the estimate. Enter the IRS date if different.</Text>
        </>}
        {draft.firstUseMonth && <>
        <Text style={labelStyle}>Has your company filed Form 2290 for this truck for this July–June tax year?</Text>
        <Text style={helpStyle}>Check your company's stamped Schedule 1 for this VIN. A seller's filing is separate.</Text>
        <Choice value={draft.filing || "unknown"} options={[["filed_paid", "Yes · tax paid"],
          ["filed_suspended", "Yes · tax suspended"], ["not_filed", "No · not filed"],
          ["unknown", "Not sure"]]} onChange={filing => {
            setFilingTouched(true);
            change(filing.startsWith("filed_") ? { filing }
              : { filing, filedOn: undefined, proofReference: undefined, reviewedVin: undefined });
          }} />
        {(draft.filing === "filed_paid" || draft.filing === "filed_suspended") && <>
          {draft.filing === "filed_suspended" && <>
            <Text style={labelStyle}>Is this truck still within the suspension mileage limit?</Text>
            <Text style={helpStyle}>The usual limit is 5,000 public-highway miles for the tax year, or 7,500 for an agricultural vehicle. If exceeded, review the additional tax filing rules.</Text>
            <Choice value={draft.suspensionMileage || "unknown"} options={[["within_limit", "Within applicable limit"],
              ["exceeded", "Exceeded the limit"], ["unknown", "Not sure"]]}
              onChange={suspensionMileage => change({ suspensionMileage })} />
          </>}
          <Text style={labelStyle}>Date filed</Text>
          <TextInput style={inputStyle} value={filedOnInput} onChangeText={value => setFiledOnInput(formatDateInput(value))}
            placeholder="MM-DD-YYYY" accessibilityLabel="Form 2290 filing date" />
          <Text style={labelStyle}>Where is the IRS-stamped Schedule 1?</Text>
          <TextInput style={inputStyle} value={draft.proofReference || ""} onChangeText={proofReference => change({ proofReference })}
            placeholder="For example, company tax folder" accessibilityLabel="Schedule 1 proof location" />
          <Text style={helpStyle}>You can add the proof location later.</Text>
        </>}
        </>}
      </>}
    </>}
    <Pressable onPress={() => void Linking.openURL(period === currentTaxPeriod
      ? currentGuide : `https://www.irs.gov/pub/irs-prior/i2290--${period}.pdf`)} style={{ marginTop: 12 }}>
      <Text style={{ color: "#27500A", textDecorationLine: "underline" }}>Read IRS Form 2290 instructions for this year ›</Text>
    </Pressable>
    <Pressable disabled={disabled || saving} onPress={() => void save()} style={{ marginTop: 13,
      backgroundColor: "#27500A", alignSelf: "flex-start", paddingVertical: 10, paddingHorizontal: 13, borderRadius: 8 }}>
      <Text style={{ color: "white", fontWeight: "700" }}>{saving ? "Saving…" : "Save Form 2290 review"}</Text>
    </Pressable>
    {!!message && <Text accessibilityRole="alert" style={{ marginTop: 8, color: "#27500A" }}>{message}</Text>}
  </View>;
}
