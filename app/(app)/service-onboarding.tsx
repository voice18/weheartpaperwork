import { useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { functions, servicePlansV2Enabled } from "../../lib/firebase";
import { formatDateInput, isoToInput, optionalInputToIso } from "../../lib/dateUtils";

type Mode = "setup" | "assisted" | "managed";
type Driver = { name: string; state: string; cdlNumber: string; licenseClass: string; licenseExpiration: string;
  medicalExpiration: string; lastMvrReview: string; lastClearinghouseQuery: string };
type Vehicle = { type: string; unitNumber: string; vin: string; registrationType: string;
  usesCompanyIrpDate: boolean; registrationPermanent: boolean;
  registrationExpiration: string; inspectionDate: string };
type Dq = { driverName: string; contact: string; ownerOperator: string; roadTest: string;
  medicalEvidence: string; specialMedical: string; existingFile: string };
type Answers = { recordSource: string; recordLocation: string; company: Record<string, string>;
  companyDates: Record<string, string>; customDeadlines: string; drivers: Driver[];
  vehicles: Vehicle[]; dq: Dq[]; priority: string; alertChannel: string;
  changeReporting: string; notes: string };
type Purchase = { mode: Mode; companyName: string; quotedDrivers: string[];
  quotedTrucks: string[]; quotedTrailers: string[]; dqFiles: number;
  preferredPhone: string; textPermission: boolean; answers: Answers | null;
  status: "not_started" | "draft" | "submitted" };
const companyItems: { key: string; label: string; date?: string }[] = [
  { key: "mcs150", label: "MCS-150 / USDOT update" },
  { key: "form2290", label: "Form 2290 for the current tax period" },
  { key: "fmcsaPortal", label: "FMCSA Portal access" },
  { key: "ucr", label: "UCR registration for the current year" },
  { key: "iftaLicense", label: "IFTA license and decals for this calendar year" },
  { key: "iftaReturn", label: "Most recently due quarterly IFTA return" },
  { key: "irp", label: "Company IRP renewal, if your apportioned trucks share one date", date: "Shared IRP renewal" },
  { key: "insurance", label: "Commercial auto insurance", date: "Policy expiration" },
  { key: "consortium", label: "Drug and alcohol consortium", date: "Membership renewal" },
  { key: "boc3", label: "BOC-3 process agent designation" },
];
const emptyDriver = (name = ""): Driver => ({ name, state: "", cdlNumber: "", licenseClass: "",
  licenseExpiration: "", medicalExpiration: "", lastMvrReview: "", lastClearinghouseQuery: "" });
const emptyVehicle = (type = "truck", unitNumber = ""): Vehicle => ({ type, unitNumber, vin: "",
  registrationType: "", usesCompanyIrpDate: false, registrationPermanent: false,
  registrationExpiration: "", inspectionDate: "" });
const emptyDq = (driverName = ""): Dq => ({ driverName, contact: "", ownerOperator: "unsure",
  roadTest: "unsure", medicalEvidence: "unsure", specialMedical: "unsure", existingFile: "unsure" });
const blank = (): Answers => ({ recordSource: "", recordLocation: "", company: {},
  companyDates: {}, customDeadlines: "", drivers: [], vehicles: [], dq: [],
  priority: "", alertChannel: "", changeReporting: "", notes: "" });
const toInput = (row: Answers): Answers => ({ ...row,
  companyDates: Object.fromEntries(Object.entries(row.companyDates || {}).map(([key, value]) => [key, isoToInput(value)])),
  drivers: (row.drivers || []).map(driver => ({ ...driver,
    licenseExpiration: isoToInput(driver.licenseExpiration), medicalExpiration: isoToInput(driver.medicalExpiration),
    lastMvrReview: isoToInput(driver.lastMvrReview), lastClearinghouseQuery: isoToInput(driver.lastClearinghouseQuery) })),
  vehicles: (row.vehicles || []).map(unit => ({ ...unit,
    registrationExpiration: isoToInput(unit.registrationExpiration), inspectionDate: isoToInput(unit.inspectionDate) })),
});
function toServer(row: Answers): Answers {
  const convert = (input: string) => {
    const result = optionalInputToIso(input || "");
    if (result === null) throw new Error("Use a real MM-DD-YYYY date or leave it blank.");
    return result;
  };
  return { ...row,
    companyDates: Object.fromEntries(Object.entries(row.companyDates).map(([key, value]) => [key, convert(value)])),
    drivers: row.drivers.map(driver => ({ ...driver,
      licenseExpiration: convert(driver.licenseExpiration), medicalExpiration: convert(driver.medicalExpiration),
      lastMvrReview: convert(driver.lastMvrReview), lastClearinghouseQuery: convert(driver.lastClearinghouseQuery) })),
    vehicles: row.vehicles.map(unit => ({ ...unit,
      registrationExpiration: convert(unit.registrationExpiration), inspectionDate: convert(unit.inspectionDate) })),
  };
}

function Field({ label, value, onChangeText, date = false, multiline = false }:
  { label: string; value: string; onChangeText: (value: string) => void; date?: boolean; multiline?: boolean }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} style={[styles.input, multiline && styles.multiline]}
      value={value || ""} onChangeText={text => onChangeText(date ? formatDateInput(text) : text)}
      keyboardType={date ? "number-pad" : "default"} placeholder={date ? "MM-DD-YYYY, if known" : ""}
      multiline={multiline} /></View>;
}
function Choices({ label, selected, options, onSelect }: { label: string; selected: string;
  options: { value: string; text: string }[]; onSelect: (value: string) => void }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text>
    <View style={styles.choices}>{options.map(option => <Pressable key={option.value}
      accessibilityRole="button" accessibilityState={{ selected: selected === option.value }}
      style={[styles.choice, selected === option.value && styles.selected]}
      onPress={() => onSelect(option.value)}><Text style={selected === option.value ? styles.selectedText : styles.choiceText}>{option.text}</Text></Pressable>)}</View>
  </View>;
}
const statusOptions = [
  { value: "yes", text: "Current / done" }, { value: "no", text: "Needs work" },
  { value: "unsure", text: "Not sure" }, { value: "na", text: "Does not apply" },
];
const yesNo = [{ value: "yes", text: "Yes" }, { value: "no", text: "No" },
  { value: "unsure", text: "Not sure" }];

export default function ServiceOnboarding() {
  const router = useRouter();
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [answers, setAnswers] = useState<Answers>(blank);
  const [step, setStep] = useState(0);
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (Platform.OS !== "web" || !servicePlansV2Enabled) { setLoading(false); return; }
    let active = true;
    void httpsCallable<Record<string, never>, Purchase>(functions, "getPaidOnboardingV2")({})
      .then(result => {
        if (!active) return;
        const row = result.data;
        setPurchase(row);
        setAnswers(row.answers ? toInput(row.answers) : {
          ...blank(),
          drivers: row.quotedDrivers.map(name => emptyDriver(name)),
          vehicles: [...row.quotedTrucks.map(unit => emptyVehicle("truck", unit)),
            ...row.quotedTrailers.map(unit => emptyVehicle("trailer", unit))],
          dq: Array.from({ length: row.dqFiles }, (_, index) => emptyDq(row.quotedDrivers[index] || "")),
          alertChannel: row.mode === "assisted" && row.textPermission ? "text" : "",
        });
      })
      .catch(cause => { if (active) setError(cause instanceof Error && cause.message !== "internal"
        ? cause.message : "We could not load your setup questions. Your payment is still recorded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadAttempt]);
  const change = <K extends keyof Answers>(key: K, value: Answers[K]) =>
    setAnswers(current => ({ ...current, [key]: value }));
  const driverField = (index: number, key: keyof Driver, value: string) =>
    change("drivers", answers.drivers.map((row, position) => position === index ? { ...row, [key]: value } : row));
  const vehicleField = (index: number, key: keyof Vehicle, value: string) =>
    change("vehicles", answers.vehicles.map((row, position) => position === index ? { ...row, [key]: value } : row));
  const dqField = (index: number, key: keyof Dq, value: string) =>
    change("dq", answers.dq.map((row, position) => position === index ? { ...row, [key]: value } : row));
  const save = async (submit: boolean, advance = false) => {
    if (working) return;
    setWorking(true); setError(""); setNotice("");
    try {
      const result = await httpsCallable<{ answers: Answers; submit: boolean }, { status: string }>(
        functions, "savePaidOnboardingV2")({ answers: toServer(answers), submit });
      if (submit) { setPurchase(current => current ? { ...current, status: "submitted" } : null); setEditing(false); }
      else if (advance) setStep(current => current + 1);
      setNotice(result.data.status === "submitted"
        ? "Your setup answers were sent. We will review them and contact you about anything missing."
        : "Draft saved. You can return to finish it later.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save your answers."); }
    finally { setWorking(false); }
  };
  if (loading) return <View style={styles.page}><ActivityIndicator /></View>;
  if (Platform.OS !== "web" || !servicePlansV2Enabled) return <View style={styles.page}><Text>Complete setup questions on the website.</Text></View>;
  if (!purchase) return <View style={styles.page}><View style={styles.panel}>
    <Text style={styles.title}>Setup questions are not ready</Text>
    <Text style={styles.body}>{error || "Payment confirmation may still be processing. Return to your plan and refresh its status."}</Text>
    <Pressable onPress={() => { setError(""); setLoading(true); setLoadAttempt(current => current + 1); }}>
      <Text style={styles.link}>Try loading questions again</Text>
    </Pressable>
    <Pressable onPress={() => router.replace("/(app)/service-plan" as any)}><Text style={styles.link}>‹ View my plan</Text></Pressable>
  </View></View>;
  const modeLabel = purchase.mode === "setup" ? "One-time Setup Help"
    : purchase.mode === "assisted" ? "Assisted Tracking" : "Managed Support";
  const steps = purchase.dqFiles > 0
    ? ["Records", "Company", "Drivers", "Fleet", "Driver files", "Review"]
    : ["Records", "Company", "Drivers", "Fleet", "Review"];
  const review = step === steps.length - 1;
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.wrap}>
      <Pressable onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.link}>‹ Dashboard</Text></Pressable>
      <Text style={styles.eyebrow}>PAID SERVICE SETUP · {modeLabel.toUpperCase()}</Text>
      <Text style={styles.title}>Send us what we need to get started.</Text>
      <Text style={styles.body}>{purchase.companyName} · Your purchase is confirmed. We already have the names and units you listed before checkout. Add only details missing from your dashboard or records. Unknown answers can stay blank.</Text>
      <Text style={styles.body}>We will verify this information before changing your dashboard. We will arrange a secure way to collect documents; do not type passwords, Social Security numbers, or private records here.</Text>
      {purchase.status === "submitted" && !editing ? <View style={styles.panel}>
        <Text style={styles.heading}>Setup answers received</Text>
        <Text style={styles.body}>We will review your answers and contact you about missing records. Your dashboard is available now.</Text>
        <Pressable style={styles.secondary} onPress={() => { setEditing(true); setStep(0); }}><Text style={styles.link}>Review or update my answers</Text></Pressable>
        <Pressable style={styles.button} onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.buttonText}>Go to my dashboard</Text></Pressable>
      </View> : <>
        <Text style={styles.progress}>Step {step + 1} of {steps.length} · {steps[step]}</Text>
        <View style={styles.panel}>
          {step === 0 && <>
            <Text style={styles.heading}>Where are your current records?</Text>
            <Choices label="How are your records organized now?" selected={answers.recordSource}
              options={[{ value: "existing", text: "Dashboard, folder or spreadsheet" },
                { value: "starting", text: "Starting from scratch" }, { value: "unsure", text: "Not sure" }]}
              onSelect={value => change("recordSource", value)} />
            {answers.recordSource === "existing" && <Field label="Where can we find them? Do not include passwords." value={answers.recordLocation}
              onChangeText={value => change("recordLocation", value)} multiline />}
            <Field label="What needs attention first? (optional)" value={answers.priority}
              onChangeText={value => change("priority", value)} multiline />
            {purchase.mode === "assisted" && <Choices label="How should we alert you about deadlines?"
              selected={answers.alertChannel}
              options={[{ value: "call", text: "Phone call" }, { value: "email", text: "Email" },
                ...(purchase.textPermission ? [{ value: "text", text: "Service text" }] : [])]}
              onSelect={value => change("alertChannel", value)} />}
            {purchase.mode === "managed" && <Choices label="How will you tell us when drivers or equipment change?"
              selected={answers.changeReporting}
              options={[{ value: "company_tells_us", text: "Someone at our company will tell you" },
                { value: "review_connection", text: "Discuss a connection to our system" }]}
              onSelect={value => change("changeReporting", value)} />}
            {purchase.mode === "setup" && <Text style={styles.body}>This is the one-time $99 setup. We will enter verified starting records, then you will maintain them in your free dashboard.</Text>}
          </>}
          {step === 1 && <>
            <Text style={styles.heading}>Company filings and renewals</Text>
            <Text style={styles.body}>These are your current answers, not proof of a completed filing. Leave any item blank if it is already documented in your dashboard; we will verify before updating it.</Text>
            <Text style={styles.body}>IFTA licenses expire December 31. Renew through your base jurisdiction by year-end, unless it confirms automatic renewal. January and February are extra time to display new decals after timely renewal, not to file. Tell us whether you have this year's credentials; no date is needed. IRP and truck plates are separate.</Text>
            {companyItems.map(item => <View key={item.key} style={styles.item}>
              <Choices label={item.label} selected={answers.company[item.key] || ""}
                options={statusOptions} onSelect={value => change("company", { ...answers.company, [item.key]: value })} />
              {item.date && <Field label={item.date + " date, if known"} date
                value={answers.companyDates[item.key] || ""}
                onChangeText={value => change("companyDates", { ...answers.companyDates, [item.key]: value })} />}
            </View>)}
            <Field label="Other state-specific or custom deadlines (optional)" value={answers.customDeadlines}
              onChangeText={value => change("customDeadlines", value)} multiline />
          </>}
          {step === 2 && <>
            <Text style={styles.heading}>Driver records</Text>
            <Text style={styles.body}>We prefilled drivers listed for this purchase. Existing dashboard records do not need to be entered again. Leave dates blank if you do not know them.</Text>
            {answers.drivers.map((driver, index) => <View key={index} style={styles.item}>
              <Text style={styles.subheading}>Driver {index + 1}</Text>
              <Field label="Full name" value={driver.name} onChangeText={value => driverField(index, "name", value)} />
              <Field label="CDL number (if known)" value={driver.cdlNumber}
                onChangeText={value => driverField(index, "cdlNumber", value)} />
              <View style={styles.row}>
                <Field label="License state" value={driver.state} onChangeText={value => driverField(index, "state", value)} />
                <Choices label="License class" selected={driver.licenseClass}
                  options={["A", "B", "C", "other", "unsure"].map(value => ({ value, text: value }))}
                  onSelect={value => driverField(index, "licenseClass", value)} />
              </View>
              {([["licenseExpiration", "CDL expiration"], ["medicalExpiration", "Medical qualification expiration"],
                ["lastMvrReview", "Last annual MVR review"], ["lastClearinghouseQuery", "Last Clearinghouse query"]] as [keyof Driver, string][])
                .map(([key, label]) => <Field key={key} label={label} date value={driver[key]}
                  onChangeText={value => driverField(index, key, value)} />)}
              <Pressable onPress={() => change("drivers", answers.drivers.filter((_, position) => position !== index))}><Text style={styles.link}>Remove this intake row</Text></Pressable>
            </View>)}
            <Pressable style={styles.secondary} onPress={() => change("drivers", [...answers.drivers, emptyDriver()])}><Text style={styles.link}>+ Add a driver missing from your dashboard</Text></Pressable>
          </>}
          {step === 3 && <>
            <Text style={styles.heading}>Truck and trailer records</Text>
            <Text style={styles.body}>We prefilled units listed for this purchase. Tell us how each unit is registered. Trucks with their own plate renewal keep that date here. A permanent trailer registration has no annual renewal date. We will check the records you provide.</Text>
            {answers.vehicles.map((unit, index) => <View key={index} style={styles.item}>
              <Text style={styles.subheading}>{unit.type === "trailer" ? "Trailer" : "Truck"} {index + 1}</Text>
              <Choices label="Unit type" selected={unit.type}
                options={[{ value: "truck", text: "Truck" }, { value: "trailer", text: "Trailer" }]}
                onSelect={value => change("vehicles", answers.vehicles.map((item, position) =>
                  position === index ? { ...item, type: value, registrationType: "",
                    usesCompanyIrpDate: false, registrationPermanent: false, registrationExpiration: "" } : item))} />
              <Field label="Unit number" value={unit.unitNumber} onChangeText={value => vehicleField(index, "unitNumber", value)} />
              <Field label="VIN or serial number (optional)" value={unit.vin} onChangeText={value => vehicleField(index, "vin", value)} />
              {unit.type === "truck" ? <>
                <Choices label="How is this truck plated?" selected={unit.registrationType || ""}
                  options={[{ value: "irp", text: "Apportioned (IRP)" },
                    { value: "other", text: "Other truck plate" }, { value: "unsure", text: "Not sure" }]}
                  onSelect={value => change("vehicles", answers.vehicles.map((item, position) =>
                    position === index ? { ...item, registrationType: value,
                      usesCompanyIrpDate: false, registrationExpiration: "" } : item))} />
                {unit.registrationType === "irp" && <Choices
                  label="Does this truck share the company IRP renewal date entered above?"
                  selected={unit.usesCompanyIrpDate ? "yes" : "no"}
                  options={[{ value: "yes", text: "Yes, use company date" },
                    { value: "no", text: "No, enter this truck's date" }]}
                  onSelect={value => change("vehicles", answers.vehicles.map((item, position) =>
                    position === index ? { ...item, usesCompanyIrpDate: value === "yes",
                      registrationExpiration: "" } : item))} />}
              </> : <Choices label="Does this trailer have permanent registration?"
                selected={unit.registrationPermanent ? "yes" : "no"}
                options={[{ value: "yes", text: "Yes, permanent" }, { value: "no", text: "No, it renews" }]}
                onSelect={value => change("vehicles", answers.vehicles.map((item, position) =>
                  position === index ? { ...item, registrationPermanent: value === "yes",
                    registrationExpiration: "" } : item))} />}
              {!unit.registrationPermanent && !unit.usesCompanyIrpDate &&
                <Field label={unit.type === "truck" ? "This truck's plate expiration, if known" : "Trailer registration expiration, if known"}
                  date value={unit.registrationExpiration}
                  onChangeText={value => vehicleField(index, "registrationExpiration", value)} />}
              <Field label="Next annual inspection due date, if known" date value={unit.inspectionDate}
                onChangeText={value => vehicleField(index, "inspectionDate", value)} />
              <Pressable onPress={() => change("vehicles", answers.vehicles.filter((_, position) => position !== index))}><Text style={styles.link}>Remove this intake row</Text></Pressable>
            </View>)}
            <Pressable style={styles.secondary} onPress={() => change("vehicles", [...answers.vehicles, emptyVehicle()])}><Text style={styles.link}>+ Add a truck or trailer missing from your dashboard</Text></Pressable>
          </>}
          {purchase.dqFiles > 0 && step === 4 && <>
            <Text style={styles.heading}>Driver qualification file preparation</Text>
            <Text style={styles.body}>You purchased {purchase.dqFiles} {purchase.dqFiles === 1 ? "file" : "files"}. Tell us what is already on hand. We will arrange secure document collection. You order, review, and retain MVRs.</Text>
            {answers.dq.map((driver, index) => <View key={index} style={styles.item}>
              <Text style={styles.subheading}>File {index + 1}</Text>
              <Field label="Driver name" value={driver.driverName} onChangeText={value => dqField(index, "driverName", value)} />
              <Field label="Best way to reach this driver (optional)" value={driver.contact}
                onChangeText={value => dqField(index, "contact", value)} />
              <Choices label="Does a driver file already exist?" selected={driver.existingFile}
                options={yesNo} onSelect={value => dqField(index, "existingFile", value)} />
              <Choices label="Is this driver the owner-operator?" selected={driver.ownerOperator}
                options={yesNo} onSelect={value => dqField(index, "ownerOperator", value)} />
              <Choices label="Signed road-test certificate or accepted equivalent on file?" selected={driver.roadTest}
                options={[{ value: "on_file", text: "On file" }, { value: "missing", text: "Missing" },
                  { value: "unsure", text: "Not sure" }]} onSelect={value => dqField(index, "roadTest", value)} />
              <Choices label="Medical qualification evidence" selected={driver.medicalEvidence}
                options={[{ value: "state_record", text: "State record" }, { value: "certificate", text: "Certificate" },
                  { value: "missing", text: "None yet" }, { value: "unsure", text: "Not sure" }]}
                onSelect={value => dqField(index, "medicalEvidence", value)} />
              <Choices label="Medical variance, exemption, or SPE certificate?" selected={driver.specialMedical}
                options={yesNo} onSelect={value => dqField(index, "specialMedical", value)} />
            </View>)}
          </>}
          {review && <>
            <Text style={styles.heading}>Review your setup request</Text>
            <Text style={styles.body}>Purchased service: {modeLabel}. We have {answers.drivers.length} driver intake rows and {answers.vehicles.length} equipment rows. Your answers do not mark a filing complete or change a deadline until we verify it.</Text>
            <Text style={styles.body}>Current records: {answers.recordSource === "existing" ? "In an existing system" : answers.recordSource === "starting" ? "Starting from scratch" : answers.recordSource === "unsure" ? "Not sure" : "Not selected"}.</Text>
            <Field label="Anything else we should know? (optional)" value={answers.notes}
              onChangeText={value => change("notes", value)} multiline />
            <Text style={styles.body}>We will contact you for supporting documents through an agreed secure channel. No documents or requests are sent by this form.</Text>
          </>}
        </View>
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {!!notice && <Text style={styles.notice}>{notice}</Text>}
        <View style={styles.actions}>
          {step > 0 && <Pressable style={styles.secondary} disabled={working}
            onPress={() => { setError(""); setNotice(""); setStep(current => current - 1); }}><Text style={styles.link}>‹ Previous step</Text></Pressable>}
          <Pressable style={styles.secondary} disabled={working} onPress={() => void save(false)}>
            <Text style={styles.link}>{working ? "Saving…" : "Save draft"}</Text></Pressable>
          <Pressable style={styles.button} disabled={working}
            onPress={() => void save(review, !review)}>
            <Text style={styles.buttonText}>{working ? "Saving…" : review ? "Send setup answers" : "Save and continue ›"}</Text>
          </Pressable>
        </View>
      </>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", backgroundColor: "#F8F7F2", padding: 20 },
  wrap: { width: "100%", maxWidth: 860, gap: 15 },
  panel: { backgroundColor: "white", borderWidth: 1, borderColor: "#DDDCD3", borderRadius: 14, padding: 22, gap: 16 },
  eyebrow: { color: "#27500A", fontSize: 13, fontWeight: "800", letterSpacing: 1 },
  title: { color: "#1A1915", fontSize: 30, fontWeight: "800" },
  heading: { color: "#27500A", fontSize: 22, fontWeight: "800" },
  subheading: { color: "#1A1915", fontSize: 18, fontWeight: "800" },
  body: { color: "#55554F", fontSize: 16, lineHeight: 24 },
  progress: { color: "#27500A", fontWeight: "800", fontSize: 16 },
  item: { borderTopWidth: 1, borderColor: "#DDDCD3", paddingTop: 18, gap: 12 },
  field: { flexGrow: 1, flexShrink: 0, minWidth: 200, gap: 6 },
  label: { color: "#30302B", fontWeight: "700", fontSize: 15 },
  input: { borderWidth: 1, borderColor: "#BBBDB3", borderRadius: 9, padding: 12, fontSize: 16, minHeight: 48, color: "#1A1915" },
  multiline: { minHeight: 90, textAlignVertical: "top" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { borderWidth: 1, borderColor: "#B8C8AC", borderRadius: 9, padding: 10 },
  selected: { backgroundColor: "#27500A", borderColor: "#27500A" },
  choiceText: { color: "#27500A", fontWeight: "700" },
  selectedText: { color: "white", fontWeight: "800" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  secondary: { borderWidth: 1, borderColor: "#A6BB92", borderRadius: 10, padding: 13, alignItems: "center" },
  button: { backgroundColor: "#27500A", borderRadius: 10, padding: 13, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "800", fontSize: 16 },
  link: { color: "#27500A", fontWeight: "700", fontSize: 16 },
  error: { color: "#A32D2D", fontSize: 15 },
  notice: { color: "#27500A", backgroundColor: "#EAF3DC", padding: 12, borderRadius: 9 },
});
