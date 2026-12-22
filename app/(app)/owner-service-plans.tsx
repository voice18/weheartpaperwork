import { useEffect, useState } from "react";
import MotusSetupQueue from "../../components/owner/MotusSetupQueue";
import { useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { auth, functions, servicePlansV2Enabled } from "../../lib/firebase";
import { formatDateInput, isoToInput, optionalInputToIso } from "../../lib/dateUtils";

type Account = { carrierId: string; quoteId: string; companyName: string; status: string;
  onboardingStatus: string;
  plan: "assisted" | "managed"; activeDrivers: number; scope: string;
  intake: { drivers: string[]; trucks: string[]; trailers: string[] }; intakeConfirmed: boolean; dqFiles: number;
  billingStatus: string | null; billingMonthlyCents: number | null;
  currentDriverCount: number | null; tierReviewRequired: boolean; cancelAtPeriodEnd: boolean;
  cancelAtMillis: number | null;
  firstPaymentRefunded: boolean;
  unitScopeNeedsReview: boolean;
  preferredEmail: string; preferredPhone: string; textPermission: boolean;
  price: { monthlyCents: number; setupCents: number; firstPaymentCents: number; customRate: boolean } | null };
type FreeSetup = { carrierId: string; status: string; contactEmail: string; paidAtMillis: number | null; onboardingStatus: string };
type DqOrder = { id: string; carrierId: string; driverId: string; driverName: string;
  companyName: string; contactEmail: string; contactPhone: string; paidAtMillis: number | null };
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const shownDate = (value: string | undefined) => value ? isoToInput(value) : "unknown";
const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() ===
  b.trim().replace(/\s+/g, " ").toLowerCase();
const companyQuestionLabels: Record<string, string> = {
  ucr: "UCR registration", form2290: "Form 2290", iftaReturn: "Quarterly IFTA return",
  insurance: "Commercial auto insurance", iftaLicense: "IFTA license and decals",
  irp: "IRP registration", consortium: "Drug and alcohol consortium",
  boc3: "BOC-3", fmcsaPortal: "FMCSA Portal", mcs150: "MCS-150 / USDOT update",
};
const statusLabels: Record<string, string> = {
  yes: "Customer says current / done", no: "Customer says needs work",
  unsure: "Customer is not sure", na: "Customer says does not apply",
};

function SetupAnswers({ carrierId, status }: { carrierId: string; status: string }) {
  const shownStatus = status || "not_started";
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, any> | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const view = async () => {
    if (open) { setOpen(false); return; }
    setLoading(true); setError("");
    try {
      const result = await httpsCallable<{ carrierId: string }, { answers: Record<string, any> | null }>(
        functions, "getPaidOnboardingV2")({ carrierId });
      setAnswers(result.data.answers); setOpen(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load setup answers."); }
    finally { setLoading(false); }
  };
  const rows = answers ? [
    ["Records", `${answers.recordSource || "not selected"}${answers.recordLocation ? ` · ${answers.recordLocation}` : ""}`],
    ["Needs attention", answers.priority || "No priority given"],
    ...Object.entries(answers.company || {}).filter(([, value]) => !!value)
      .map(([key, value]) => [`Company · ${companyQuestionLabels[key] || key}`,
        `${statusLabels[String(value)] || value}${answers.companyDates?.[key] ? ` · ${shownDate(answers.companyDates[key])}` : ""}`]),
    ["Other deadlines", answers.customDeadlines || "None listed"],
    ...(answers.drivers || []).map((driver: any) => [`Driver · ${driver.name}`,
      `CDL ${driver.cdlNumber || "number not provided"} · ${driver.state || "state unknown"} ${driver.licenseClass || "class unknown"} · expires ${shownDate(driver.licenseExpiration)} · medical ${shownDate(driver.medicalExpiration)} · MVR ${shownDate(driver.lastMvrReview)} · Clearinghouse ${shownDate(driver.lastClearinghouseQuery)}`]),
    ...(answers.vehicles || []).map((unit: any) => [`${unit.type} · ${unit.unitNumber}`,
      `VIN/serial ${unit.vin || "unknown"} · ${unit.registrationPermanent ? "permanent trailer registration" : unit.usesCompanyIrpDate ? `uses company IRP renewal date ${shownDate(answers.companyDates?.irp)}` : `${unit.registrationType || "registration type unknown"} plate renewal ${shownDate(unit.registrationExpiration)}`} · next inspection due ${shownDate(unit.inspectionDate)}`]),
    ...(answers.dq || []).map((driver: any) => [`DQ file · ${driver.driverName}`,
      `Existing file ${driver.existingFile} · road test ${driver.roadTest} · medical evidence ${driver.medicalEvidence} · medical variance ${driver.specialMedical}`]),
    ...(answers.alertChannel ? [["Contact preference", answers.alertChannel]] : []),
    ...(answers.changeReporting ? [["Roster changes", answers.changeReporting === "company_tells_us"
      ? "Company will report driver and equipment changes" : "Discuss a system connection"]] : []),
    ["Other notes", answers.notes || "None"],
  ] : [];
  return <View style={{ gap: 8 }}>
    <Text style={styles.body}>Setup questions: {shownStatus.replace(/_/g, " ")}</Text>
    {shownStatus !== "not_started" && <Pressable style={styles.secondary} onPress={() => void view()}>
      <Text style={styles.link}>{loading ? "Loading…" : open ? "Hide customer answers" : "Read customer setup answers"}</Text>
    </Pressable>}
    {!!error && <Text style={styles.error}>{error}</Text>}
    {open && (rows.length ? rows.map(([label, value], index) => <Text key={index} style={styles.body}>
      {label}: {value}</Text>) : <Text style={styles.body}>No answers saved yet.</Text>)}
  </View>;
}

type DriverIntake = { name: string; cdlNumber: string; cdlClass: string; cdlState: string;
  cdlExpiration: string; medicalExpiration: string };
type VehicleIntake = { type: "truck" | "trailer"; unitNumber: string; vin: string;
  registrationPermanent: boolean; registrationVerification: string;
  registrationExpiration: string; inspectionExpiration: string };
function IntakeSetup({ row, onSaved }: { row: Account; onSaved: () => Promise<void> }) {
  const [drivers, setDrivers] = useState<DriverIntake[]>(() => row.intake.drivers.map(name => ({
    name, cdlNumber: "", cdlClass: "", cdlState: "", cdlExpiration: "", medicalExpiration: "" })));
  const [vehicles, setVehicles] = useState<VehicleIntake[]>(() => [
    ...row.intake.trucks.map(unitNumber => ({ type: "truck" as const, unitNumber, vin: "",
      registrationPermanent: false, registrationVerification: "", registrationExpiration: "", inspectionExpiration: "" })),
    ...row.intake.trailers.map(unitNumber => ({ type: "trailer" as const, unitNumber, vin: "",
      registrationPermanent: false, registrationVerification: "", registrationExpiration: "", inspectionExpiration: "" })),
  ]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [prefillNotice, setPrefillNotice] = useState("");
  const prefill = async () => {
    setWorking(true); setError(""); setPrefillNotice("");
    try {
      const result = await httpsCallable<{ carrierId: string }, { answers: Record<string, any> | null }>(
        functions, "getPaidOnboardingV2")({ carrierId: row.carrierId });
      const answers = result.data.answers;
      if (!answers) { setPrefillNotice("This customer has not saved setup answers yet."); return; }
      const sourceDrivers = Array.isArray(answers.drivers) ? answers.drivers : [];
      const sourceVehicles = Array.isArray(answers.vehicles) ? answers.vehicles : [];
      setDrivers(previous => previous.map(driver => {
        const source = sourceDrivers.find((item: any) => sameName(item.name || "", driver.name));
        if (!source) return driver;
        return { ...driver,
          cdlNumber: driver.cdlNumber || source.cdlNumber || "",
          cdlClass: driver.cdlClass || (/^[ABC]$/.test(source.licenseClass || "") ? source.licenseClass : ""),
          cdlState: driver.cdlState || (source.state || "").toUpperCase(),
          cdlExpiration: driver.cdlExpiration || isoToInput(source.licenseExpiration || ""),
          medicalExpiration: driver.medicalExpiration || isoToInput(source.medicalExpiration || ""),
        };
      }));
      setVehicles(previous => previous.map(vehicle => {
        const source = sourceVehicles.find((item: any) => item.type === vehicle.type &&
          sameName(item.unitNumber || "", vehicle.unitNumber));
        if (!source) return vehicle;
        const registration = source.registrationPermanent ? "" : source.usesCompanyIrpDate
          ? answers.companyDates?.irp || "" : source.registrationExpiration || "";
        const permanent = vehicle.registrationPermanent || source.registrationPermanent === true;
        return { ...vehicle,
          vin: vehicle.vin || source.vin || "",
          registrationPermanent: permanent,
          registrationExpiration: permanent ? "" : vehicle.registrationExpiration || isoToInput(registration),
          inspectionExpiration: vehicle.inspectionExpiration || isoToInput(source.inspectionDate || ""),
        };
      }));
      setPrefillNotice("Matching customer answers filled blank fields and the trailer registration choice. Verify every value before saving to the dashboard.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load customer answers."); }
    finally { setWorking(false); }
  };
  const save = async () => {
    if (vehicles.some(vehicle => vehicle.registrationPermanent && vehicle.registrationVerification.trim().length < 8)) {
      setError("For a permanent trailer plate, name the registration document or verification source.");
      return;
    }
    if (vehicles.some(vehicle => vehicle.registrationPermanent && vehicle.registrationExpiration)) {
      setError("Clear the registration date for a trailer with permanent plates.");
      return;
    }
    const allDates = [...drivers.flatMap(row => [row.cdlExpiration, row.medicalExpiration]),
      ...vehicles.flatMap(row => [row.registrationExpiration, row.inspectionExpiration])];
    if (allDates.some(value => optionalInputToIso(value) === null)) {
      setError("Enter real dates as MM-DD-YYYY, or leave unknown dates blank.");
      return;
    }
    if (!window.confirm("Add only the listed new units after checking their CDL, VIN, and dates with the customer? Existing matches remain unchanged.")) return;
    setWorking(true); setError("");
    try {
      await httpsCallable(functions, "enterServicePlanIntakeV2")({
        carrierId: row.carrierId, intake: {
          drivers: drivers.map(driver => ({ ...driver,
            cdlExpiration: optionalInputToIso(driver.cdlExpiration),
            medicalExpiration: optionalInputToIso(driver.medicalExpiration) })),
          vehicles: vehicles.map(vehicle => ({ ...vehicle,
            registrationExpiration: optionalInputToIso(vehicle.registrationExpiration),
            inspectionExpiration: optionalInputToIso(vehicle.inspectionExpiration) })),
        } });
      await onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the units."); }
    finally { setWorking(false); }
  };
  return <View style={{ gap: 10 }}>
    <Text style={styles.heading}>Verify and enter the quoted units</Text>
    <Text style={styles.body}>Only the units listed by this customer appear here. Confirm identification and any dates before saving. Dates use MM-DD-YYYY and add hyphens as you type. Blank dates can be verified later in the work queue.</Text>
    <Pressable style={styles.secondary} disabled={working} onPress={() => void prefill()}>
      <Text style={styles.link}>Fill blank fields from customer setup answers</Text>
    </Pressable>
    {!!prefillNotice && <Text style={styles.body}>{prefillNotice}</Text>}
    {drivers.map((driver, index) => <View key={`driver-${index}`} style={styles.card}>
      <Text style={styles.heading}>Driver: {driver.name}</Text>
      {([ ["cdlNumber", "CDL number"], ["cdlClass", "CDL class (A, B, or C)"],
        ["cdlState", "Issuing state (name or 2-letter code)"], ["cdlExpiration", "CDL expiration (MM-DD-YYYY, optional)"],
        ["medicalExpiration", "Medical expiration (MM-DD-YYYY, optional)"] ] as [keyof DriverIntake, string][])
        .map(([field, label]) => <View key={field} style={{ gap: 4 }}>
          <Text style={styles.body}>{label}</Text>
          <TextInput accessibilityLabel={label} style={styles.input} placeholder={label}
            keyboardType={field.toLowerCase().includes("expiration") ? "number-pad" : "default"}
            value={driver[field]} onChangeText={value => setDrivers(previous => previous.map((item, pos) =>
              pos === index ? { ...item, [field]: field.toLowerCase().includes("expiration") ? formatDateInput(value) : value } : item))} />
        </View>)}
    </View>)}
    {vehicles.map((vehicle, index) => <View key={`vehicle-${index}`} style={styles.card}>
      <Text style={styles.heading}>{vehicle.type === "truck" ? "Truck" : "Trailer"}: {vehicle.unitNumber}</Text>
      {vehicle.type === "trailer" && <View style={{ gap: 4 }}>
        <Text style={styles.body}>Does this trailer have permanent registration? Check the registration document.</Text>
        <View style={styles.controls}>
          {([ [false, "No · expires"], [true, "Yes · permanent"] ] as const).map(([permanent, label]) =>
            <Pressable key={label} style={vehicle.registrationPermanent === permanent ? styles.button : styles.secondary}
              disabled={working} onPress={() => setVehicles(previous => previous.map((item, pos) =>
                pos === index ? { ...item, registrationPermanent: permanent,
                  registrationExpiration: permanent ? "" : item.registrationExpiration } : item))}>
              <Text style={vehicle.registrationPermanent === permanent ? styles.buttonText : styles.link}>{label}</Text>
            </Pressable>)}
        </View>
        {vehicle.registrationPermanent && <Text style={styles.body}>No registration countdown. Annual inspection is still tracked.</Text>}
        {vehicle.registrationPermanent && <TextInput accessibilityLabel="Permanent registration verification source"
          style={styles.input} placeholder="Document or source confirming permanent plates"
          value={vehicle.registrationVerification} onChangeText={value => setVehicles(previous => previous.map((item, pos) =>
            pos === index ? { ...item, registrationVerification: value } : item))} />}
      </View>}
      {([ ["vin", "VIN or serial number"],
        ["registrationExpiration", "Registration expiration (MM-DD-YYYY, optional)"],
        ["inspectionExpiration", "Inspection expiration (MM-DD-YYYY, optional)"] ] as ["vin" | "registrationExpiration" | "inspectionExpiration", string][])
        .filter(([field]) => field !== "registrationExpiration" || !vehicle.registrationPermanent)
        .map(([field, label]) => <View key={field} style={{ gap: 4 }}>
          <Text style={styles.body}>{label}</Text>
          <TextInput accessibilityLabel={label} style={styles.input} placeholder={label}
            keyboardType={field.toLowerCase().includes("expiration") ? "number-pad" : "default"}
            value={vehicle[field]} onChangeText={value => setVehicles(previous => previous.map((item, pos) =>
              pos === index ? { ...item, [field]: field.toLowerCase().includes("expiration") ? formatDateInput(value) : value } : item))} />
        </View>)}
    </View>)}
    {!!error && <Text style={styles.error}>{error}</Text>}
    <Pressable style={styles.button} disabled={working} onPress={() => void save()}>
      <Text style={styles.buttonText}>Save verified units to customer dashboard</Text>
    </Pressable>
  </View>;
}

export default function OwnerServicePlansPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [freeSetups, setFreeSetups] = useState<FreeSetup[]>([]);
  const [dqOrders, setDqOrders] = useState<DqOrder[]>([]);
  const [dqCursor, setDqCursor] = useState<string | null>(null);
  const [dqNotes, setDqNotes] = useState<Record<string, string>>({});
  const [setupCursor, setSetupCursor] = useState<string | null>(null);
  const [setupNotes, setSetupNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [setupLoading, setSetupLoading] = useState(false);
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [showCustomPrice, setShowCustomPrice] = useState<Record<string, boolean>>({});
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});
  const load = async (next?: string | null) => {
    setLoading(true); setMessage("");
    try {
      await auth.currentUser?.getIdToken(true);
      const result = await httpsCallable<{ cursor?: string }, { accounts: Account[]; nextCursor: string | null }>(
        functions, "listServicePlansV2")(next ? { cursor: next } : {});
      setAuthorized(true);
      setAccounts(previous => next
        ? [...previous, ...result.data.accounts.filter(row => !previous.some(item => item.carrierId === row.carrierId))]
        : result.data.accounts);
      setCursor(result.data.nextCursor);
    } catch (error: any) {
      setAuthorized(error?.code === "functions/permission-denied" ? false : null);
      setMessage(error instanceof Error ? error.message : "Could not load service requests.");
    } finally { setLoading(false); }
  };
  const loadSetups = async (next?: string | null) => {
    setSetupLoading(true);
    try {
      const result = await httpsCallable<{ cursor?: string }, { accounts: FreeSetup[]; nextCursor: string | null }>(
        functions, "listFreeSetupRequestsV2")(next ? { cursor: next } : {});
      setFreeSetups(previous => next
        ? [...previous, ...result.data.accounts.filter(row => !previous.some(item => item.carrierId === row.carrierId))]
        : result.data.accounts);
      setSetupCursor(result.data.nextCursor);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load setup requests."); }
    finally { setSetupLoading(false); }
  };
  const loadDqOrders = async (next?: string | null) => {
    try {
      const result = await httpsCallable<{ owner: boolean; cursor?: string },
        { orders: DqOrder[]; nextCursor: string | null }>(
        functions, "listDqFileOrdersV2")({ owner: true, ...(next ? { cursor: next } : {}) });
      setDqOrders(previous => next ? [...previous, ...result.data.orders] : result.data.orders);
      setDqCursor(result.data.nextCursor);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load DQ-file orders."); }
  };
  useEffect(() => { if (servicePlansV2Enabled && Platform.OS === "web") {
    void load(); void loadSetups(); void loadDqOrders();
  } else setLoading(false); }, []);
  const finishDqOrder = async (row: DqOrder) => {
    const note = (dqNotes[row.id] || "").trim();
    if (note.length < 12) { setMessage("Describe the completed file and how you delivered it."); return; }
    if (!window.confirm(`Mark the paid DQ-file order for ${row.driverName} at ${row.companyName} complete? Confirm the file was actually prepared and delivered.`)) return;
    setWorking(row.id); setMessage("");
    try {
      await httpsCallable(functions, "completeDqFileOrderV2")({ orderId: row.id, note });
      await loadDqOrders();
      setMessage(`${row.companyName}: DQ-file preparation marked complete. The monthly plan was not changed.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not complete the DQ-file order."); }
    finally { setWorking(""); }
  };
  const finishFreeSetup = async (row: FreeSetup) => {
    if ((setupNotes[row.carrierId] || "").trim().length < 12) {
      setMessage("Describe the records entered and how you verified them before completing this one-time setup.");
      return;
    }
    if (!window.confirm(`Mark account setup complete for ${row.contactEmail || row.carrierId}? Confirm the records were actually entered and verified.`)) return;
    setWorking(row.carrierId); setMessage("");
    try {
      await httpsCallable(functions, "completeFreeSetupWorkV2")({
        carrierId: row.carrierId, note: setupNotes[row.carrierId] || "" });
      await loadSetups();
      setMessage(`${row.contactEmail || "Customer"}: one-time setup completed. Their free app and records remain available; no recurring support was started.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not finish setup work."); }
    finally { setWorking(""); }
  };
  const revise = async (row: Account) => {
    const value = Number(custom[row.carrierId]);
    if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value * 100)) {
      setMessage("Enter a valid monthly price in dollars and cents."); return;
    }
    if (!window.confirm(`Replace ${row.companyName}'s open quote with ${money(value * 100)}/month? The customer must accept the new exact price before checkout.`)) return;
    setWorking(row.carrierId); setMessage("");
    try {
      await httpsCallable(functions, "setCustomServicePlanPriceV2")({
        carrierId: row.carrierId, monthlyCents: value * 100 });
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not revise the quote."); }
    finally { setWorking(""); }
  };
  const decline = async (row: Account) => {
    const reason = (declineReasons[row.carrierId] || "").trim();
    if (reason.length < 3) { setMessage("Add a short reason before declining this unpaid request."); return; }
    if (!window.confirm(`Decline ${row.companyName}'s unpaid request? Any open checkout will expire. No payment or service will start.`)) return;
    setWorking(row.carrierId); setMessage("");
    try {
      await httpsCallable(functions, "declineServicePlanQuoteV2")({ carrierId: row.carrierId, reason });
      await load();
      setDeclineReasons(previous => ({ ...previous, [row.carrierId]: "" }));
      setMessage(`${row.companyName}'s unpaid request was declined. The customer can submit corrected details from their free account.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not decline the request."); }
    finally { setWorking(""); }
  };
  const start = async (row: Account) => {
    if (!window.confirm(`Start ${row.plan} service for ${row.companyName}? Confirm the paid quote, contact details, and setup records first.`)) return;
    setWorking(row.carrierId); setMessage("");
    try {
      await httpsCallable(functions, "startServicePlanV2")({ carrierId: row.carrierId });
      await load();
      router.push({ pathname: "/(app)/owner-managed" as any,
        params: { carrierId: row.carrierId } });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not start service."); }
    finally { setWorking(""); }
  };
  const initializeUnitScope = async (row: Account) => {
    if (!window.confirm(`Confirm the original active drivers and vehicles for ${row.companyName}? This records which units are already covered by the paid plan. It does not change billing.`)) return;
    setWorking(row.carrierId); setMessage("");
    try {
      const result = await httpsCallable<{ carrierId: string }, { drivers: number; vehicles: number }>(
        functions, "initializeServicePlanV2UnitScope")({ carrierId: row.carrierId });
      await load();
      setMessage(`${row.companyName}: initial scope recorded for ${result.data.drivers} driver(s) and ${result.data.vehicles} vehicle(s). Billing is unchanged.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not record initial units."); }
    finally { setWorking(""); }
  };
  const reconcileTier = async (row: Account) => {
    setWorking(row.carrierId); setMessage("");
    try {
      const result = await httpsCallable<{ carrierId: string }, { status: string; monthlyCents?: number }>(
        functions, "reconcileServicePlanTierV2")({ carrierId: row.carrierId });
      await load();
      const rate = result.data.monthlyCents == null ? "" : `${money(result.data.monthlyCents)}/month`;
      const outcome = result.data.status === "updated"
        ? `Billing updated to ${rate} for the next monthly bill. No midcycle charge was added.`
        : result.data.status === "current"
          ? `Billing checked: ${rate} is already the current rate. No change was needed.`
          : result.data.status === "custom_review"
            ? "The driver count needs a custom-price review. The agreed rate has not changed."
            : result.data.status === "billing_review"
              ? "Stripe billing needs manual review. The rate was not changed."
              : `Billing check result: ${result.data.status.replace(/_/g, " ")}.`;
      setMessage(`${row.companyName}: ${outcome}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not review the tier."); }
    finally { setWorking(""); }
  };
  const verifyFirstPayment = async (row: Account) => {
    setWorking(row.carrierId); setMessage("");
    try {
      const result = await httpsCallable<{ carrierId: string }, { status: string; changed: boolean }>(
        functions, "verifyRefundedSetupV2")({ carrierId: row.carrierId });
      await load();
      setMessage(`${row.companyName}: ${result.data.status === "refunded"
        ? "The first payment was fully refunded. The $99 setup credit was removed. The subscription stays active until separately ended."
        : result.data.status === "paid"
          ? "The first payment is paid. No refund adjustment was needed."
          : "No matching first setup payment was found. Review this account before changing billing."}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not check the first payment."); }
    finally { setWorking(""); }
  };
  const endPaidHelp = async (row: Account, when: "period_end" | "now") => {
    const customer = `${row.companyName} (${row.preferredEmail || row.carrierId})`;
    const timing = when === "now"
      ? "End paid help immediately? Managed or Assisted work will stop now. This does not issue a refund. The free app and saved records remain available."
      : "End paid help at the end of the current billing period? Service continues until then and will not renew. The free app and saved records remain available.";
    if (!window.confirm(`${customer}\n\n${timing}\n\nOnly this customer's paid-help plan will change.`)) return;
    if (when === "now") {
      const expected = row.preferredEmail || row.carrierId;
      const typed = window.prompt(`To end paid help immediately for ${customer}, type ${expected} exactly:`);
      if (typed?.trim().toLowerCase() !== expected.toLowerCase()) {
        setMessage("Immediate end was not submitted. The paid plan has not changed.");
        return;
      }
    }
    setWorking(row.carrierId); setMessage("");
    try {
      const result = await httpsCallable<{ carrierId: string; quoteId: string; when: "period_end" | "now" },
        { status: string; cancelAtPeriodEnd: boolean; endAtMillis: number | null }>(
          functions, "endOwnerServicePlanV2")({ carrierId: row.carrierId, quoteId: row.quoteId, when });
      await load();
      setMessage(`${customer}: Billing ${when === "now" ? "ended immediately" :
        `will end ${result.data.endAtMillis ? new Date(result.data.endAtMillis).toLocaleDateString() : "at the current period end"}`}. The free app and records remain available. No refund was issued.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not end paid help. Check billing before trying again."); }
    finally { setWorking(""); }
  };
  const visibleAccounts = accounts.filter(row =>
    ["needs_custom_price", "quoted", "accepted", "paid_setup", "active"].includes(row.status));
  const endedAccounts = accounts.filter(row => row.status === "ended");
  if (!servicePlansV2Enabled || Platform.OS !== "web") return <View style={styles.page}><Text>This owner workspace is available on the website after the new plans launch.</Text></View>;
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.wrap}>
      <Pressable onPress={() => router.replace("/(app)/owner-managed" as any)}><Text style={styles.link}>‹ Service work queue</Text></Pressable>
      <MotusSetupQueue />
      <Text style={styles.title}>Assisted and Managed plans</Text>
      <Text style={styles.body}>The published driver tiers create standard quotes automatically. Review the customer’s listed drivers and contact details. Accounts above ten drivers wait here for your custom monthly price; coverage starts only after payment and setup review.</Text>
      <Pressable style={styles.secondary} disabled={loading || setupLoading}
        onPress={() => { void load(); void loadSetups(); void loadDqOrders(); }}><Text style={styles.link}>
          {loading || setupLoading ? "Refreshing…" : "Refresh requests"}</Text></Pressable>
      {loading && <ActivityIndicator />}
      {authorized === false && <Text style={styles.error}>This account does not have owner access. Sign in with the owner account.</Text>}
      {!!message && <Text style={message.includes("one-time setup completed") || message.includes("unpaid request was declined") || message.includes("initial scope recorded") || message.includes("Billing") || message.includes("first payment") ? styles.body : styles.error} accessibilityRole="alert">{message}</Text>}
      {authorized && visibleAccounts.length === 0 && <Text style={styles.body}>No open service-plan requests or active plans on this page.</Text>}
      {visibleAccounts.map(row => <View key={row.carrierId} style={styles.card}>
        <Text style={styles.heading}>{row.companyName} · {row.plan === "assisted" ? "Assisted Tracking" : "Managed Support"}</Text>
        {row.status === "active" && row.billingStatus && row.billingMonthlyCents != null ? <>
          <Text style={styles.heading}>Current billing · {money(row.billingMonthlyCents)}/month{row.cancelAtPeriodEnd || row.cancelAtMillis ? " · ending as scheduled" : ""}</Text>
          <Text style={styles.body}>{row.currentDriverCount === null ? "Driver count awaiting billing check" : `${row.currentDriverCount} active ${row.currentDriverCount === 1 ? "driver" : "drivers"} at the last billing check`}</Text>
          <Text style={styles.body}>Original signup quote · {row.activeDrivers} {row.activeDrivers === 1 ? "driver" : "drivers"} · {row.price ? `${money(row.price.monthlyCents)}/month` : "custom price"}. This preserves the agreed starting price for your records; current billing is shown above.</Text>
        </> : <>
          <Text style={styles.body}>{row.status.replace(/_/g, " ")} · {row.activeDrivers} quoted {row.activeDrivers === 1 ? "driver" : "drivers"} · {row.price ? `${money(row.price.monthlyCents)}/month` : "custom price needed"}</Text>
          {row.billingStatus && <Text style={styles.body}>Billing: {row.billingStatus}{row.cancelAtPeriodEnd || row.cancelAtMillis ? " · ending as scheduled" : ""} · current monthly rate {money(row.billingMonthlyCents || 0)}</Text>}
        </>}
        {row.tierReviewRequired && <Text style={styles.error}>Driver count needs a custom-price review. The agreed rate has not changed.</Text>}
        {row.status === "needs_custom_price" && <Text style={styles.error}>Next step: set a custom monthly price. The customer cannot accept or pay until you do.</Text>}
        {row.status === "quoted" && <Text style={styles.body}>Next step: the customer reviews and accepts this {row.price?.customRate ? "custom" : "published-tier"} quote. No owner quote is needed.</Text>}
        {row.status === "accepted" && <Text style={styles.body}>Next step: waiting for the customer to complete checkout. Do not start service yet.</Text>}
        {row.status === "paid_setup" && <Text style={styles.body}>Next step: verify the paid driver and equipment list, enter missing records, then start service. The Company entries below are customer answers, not verified dashboard dates. Starting service opens this company's Company, Driver, and Fleet work so you can review each requirement.</Text>}
        {row.price && <Text style={styles.body}>First payment {money(row.price.firstPaymentCents)}, including {money(row.price.setupCents)} account setup.</Text>}
        {row.firstPaymentRefunded && <Text style={styles.error}>First payment refunded. The $99 setup credit has been removed. This subscription may still renew until ended separately.</Text>}
        <Text style={styles.body}>Email: {row.preferredEmail || "not provided"} · Phone: {row.preferredPhone || "not provided"} · Service texts: {row.textPermission ? "yes" : "no"}</Text>
        <Text style={styles.body}>Intake: {row.intake.drivers.length} new drivers ({row.intake.drivers.join(", ") || "none"}); trucks {row.intake.trucks.join(", ") || "none"}; trailers {row.intake.trailers.join(", ") || "none"}. DQ files quoted: {row.dqFiles}.</Text>
        {["paid_setup", "active"].includes(row.status) && <SetupAnswers carrierId={row.carrierId} status={row.onboardingStatus} />}
        <Text style={styles.body}>{row.scope}</Text>
        {row.status === "quoted" && <Pressable style={styles.secondary}
          onPress={() => setShowCustomPrice(previous => ({ ...previous, [row.carrierId]: !previous[row.carrierId] }))}>
          <Text style={styles.link}>{showCustomPrice[row.carrierId] ? "Keep the current quote" : "Make an exception to the published price"}</Text>
        </Pressable>}
        {(row.status === "needs_custom_price" || (row.status === "quoted" && showCustomPrice[row.carrierId])) && <View style={styles.controls}>
          <Text style={styles.body}>Enter the agreed monthly rate. A new written quote replaces the open quote; the customer must accept it before checkout.</Text>
          <TextInput style={styles.input} placeholder="Custom monthly $" keyboardType="decimal-pad"
            value={custom[row.carrierId] || ""}
            onChangeText={value => setCustom(previous => ({ ...previous, [row.carrierId]: value }))} />
          <Pressable style={styles.secondary} disabled={!!working} onPress={() => void revise(row)}><Text style={styles.link}>Prepare custom price</Text></Pressable>
        </View>}
        {["needs_custom_price", "quoted", "accepted"].includes(row.status) && <View style={styles.controls}>
          <TextInput style={styles.input} placeholder="Reason for declining this unpaid request"
            value={declineReasons[row.carrierId] || ""}
            onChangeText={value => setDeclineReasons(previous => ({ ...previous, [row.carrierId]: value }))} />
          <Pressable style={styles.secondary} disabled={!!working} onPress={() => void decline(row)}>
            <Text style={styles.link}>Decline unpaid request</Text>
          </Pressable>
        </View>}
        {row.status === "paid_setup" && !row.intakeConfirmed &&
          (row.intake.drivers.length + row.intake.trucks.length + row.intake.trailers.length > 0) &&
          <IntakeSetup key={row.quoteId || row.carrierId} row={row} onSaved={async () => { await load(); }} />}
        {row.status === "paid_setup" && (row.intakeConfirmed ||
          row.intake.drivers.length + row.intake.trucks.length + row.intake.trailers.length === 0) &&
          <Pressable style={styles.button} disabled={!!working}
          onPress={() => void start(row)}><Text style={styles.buttonText}>Start paid service and open company work</Text></Pressable>}
        {row.status === "active" && <Pressable style={styles.secondary}
          onPress={() => router.push({ pathname: "/(app)/owner-managed" as any,
            params: { carrierId: row.carrierId } })}><Text style={styles.link}>Open {row.companyName}'s Company, Driver, and Fleet work</Text></Pressable>}
        {row.status === "active" && row.unitScopeNeedsReview && <Pressable style={styles.secondary}
          disabled={!!working} onPress={() => void initializeUnitScope(row)}>
          <Text style={styles.link}>Confirm initial covered units</Text>
        </Pressable>}
        {row.status === "active" && !row.cancelAtPeriodEnd && !row.cancelAtMillis && <Pressable style={styles.secondary}
          disabled={!!working} onPress={() => void reconcileTier(row)}><Text style={styles.link}>Verify driver tier and billing</Text></Pressable>}
        {row.status === "active" && <Pressable style={styles.secondary}
          disabled={!!working} onPress={() => void verifyFirstPayment(row)}><Text style={styles.link}>Check first payment and refund</Text></Pressable>}
        {["paid_setup", "active"].includes(row.status) &&
          ["active", "trialing", "past_due"].includes(row.billingStatus || "") && <View style={styles.controls}>
          <Text style={styles.heading}>End paid help for this customer</Text>
          <Text style={styles.body}>This affects {row.plan === "assisted" ? "Assisted Tracking" : "Managed Support"} only. Their free app and records stay available. Ending paid help does not refund a payment.</Text>
          {row.cancelAtPeriodEnd || row.cancelAtMillis ?
            <Text style={styles.body}>Already scheduled to end{row.cancelAtMillis ? ` on ${new Date(row.cancelAtMillis).toLocaleDateString()}` : " at the paid period end"}. You can still end it immediately.</Text> :
            <Pressable style={styles.secondary} disabled={!!working} onPress={() => void endPaidHelp(row, "period_end")}>
              <Text style={styles.link}>Schedule paid help to end at period end</Text>
            </Pressable>}
          <Pressable style={styles.secondary} disabled={!!working} onPress={() => void endPaidHelp(row, "now")}>
            <Text style={styles.link}>End paid help immediately · no automatic refund</Text>
          </Pressable>
        </View>}
      </View>)}
      {endedAccounts.length > 0 && <>
        <Text style={styles.title}>Ended paid plans</Text>
        <Text style={styles.body}>These plans no longer renew. Customers keep their free app and saved records.</Text>
        {endedAccounts.map(row => <View key={row.carrierId} style={styles.card}>
          <Text style={styles.heading}>{row.companyName} · {row.plan === "assisted" ? "Assisted Tracking" : "Managed Support"} · ended</Text>
          <Text style={styles.body}>{row.preferredEmail || row.carrierId} · Stripe status: {row.billingStatus || "pending update"}</Text>
        </View>)}
      </>}
      {!!cursor && <Pressable style={styles.secondary} disabled={loading} onPress={() => void load(cursor)}><Text style={styles.link}>{loading ? "Loading…" : "Load more companies"}</Text></Pressable>}
      <Text style={styles.title}>One-time $99 account setup</Text>
      <Text style={styles.body}>Setup only. Open each customer's Company, Driver, and Fleet records, enter verified starting dates, then mark the setup complete. Their app stays free. This does not enroll them in ongoing Assisted Tracking or Managed Support.</Text>
      {freeSetups.filter(row => row.status !== "complete").map(row => <View key={row.carrierId} style={styles.card}>
        <Text style={styles.heading}>{row.contactEmail || row.carrierId}</Text>
        <Text style={styles.body}>Paid · setup awaiting work · {row.paidAtMillis ? new Date(row.paidAtMillis).toLocaleDateString() : "date pending"}</Text>
        <SetupAnswers carrierId={row.carrierId} status={row.onboardingStatus} />
        <Pressable style={styles.button} onPress={() => router.push({ pathname: "/(app)/owner-managed" as any,
          params: { carrierId: row.carrierId, setupOnly: "1" } })}>
          <Text style={styles.buttonText}>Open one-time setup workspace</Text>
        </Pressable>
        <Text style={styles.body}>After reviewing all three sections and entering the verified starting records, describe the work below. Completion ends this setup job; it does not start recurring service.</Text>
        <TextInput style={styles.input} placeholder="What records did you enter, and how were they verified?"
          value={setupNotes[row.carrierId] || ""}
          onChangeText={value => setSetupNotes(previous => ({ ...previous, [row.carrierId]: value }))} />
        <Pressable style={styles.secondary} disabled={!!working} onPress={() => void finishFreeSetup(row)}>
          <Text style={styles.link}>Mark setup work complete</Text>
        </Pressable>
      </View>)}
      {!!setupCursor && <Pressable style={styles.secondary} disabled={setupLoading} onPress={() => void loadSetups(setupCursor)}><Text style={styles.link}>{setupLoading ? "Loading…" : "Load more setup requests"}</Text></Pressable>}
      <Text style={styles.title}>Additional DQ-file orders</Text>
      <Text style={styles.body}>Paid one-time preparation for an existing driver. Contact the customer for records, prepare the file, then record delivery here. These orders do not change the monthly service plan.</Text>
      {dqOrders.length === 0 && <Text style={styles.body}>No paid DQ-file orders are waiting.</Text>}
      {dqOrders.map(row => <View key={row.id} style={styles.card}>
        <Text style={styles.heading}>{row.companyName} · {row.driverName}</Text>
        <Text style={styles.body}>Paid $99 once · {row.paidAtMillis ? new Date(row.paidAtMillis).toLocaleDateString() : "payment confirmed"}</Text>
        <Text style={styles.body}>Email: {row.contactEmail || "not provided"} · Phone: {row.contactPhone || "not provided"}</Text>
        <Text style={styles.body}>Ask for the existing DQ records through your agreed secure contact process. Confirm the driver's identity before preparing the file.</Text>
        <TextInput style={styles.input} placeholder="What did you prepare and how did you deliver it?"
          value={dqNotes[row.id] || ""} onChangeText={value => setDqNotes(previous => ({ ...previous, [row.id]: value }))} />
        <Pressable style={styles.secondary} disabled={!!working} onPress={() => void finishDqOrder(row)}>
          <Text style={styles.link}>Mark DQ-file preparation complete</Text>
        </Pressable>
      </View>)}
      {!!dqCursor && <Pressable style={styles.secondary} onPress={() => void loadDqOrders(dqCursor)}>
        <Text style={styles.link}>Load more DQ-file orders</Text>
      </Pressable>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", padding: 20, backgroundColor: "#F8F7F2" },
  wrap: { width: "100%", maxWidth: 860, gap: 15 },
  title: { fontSize: 30, fontWeight: "800", color: "#1A1915" },
  heading: { fontSize: 20, fontWeight: "800", color: "#27500A" },
  body: { fontSize: 16, lineHeight: 23, color: "#55554F" },
  link: { fontSize: 16, fontWeight: "700", color: "#27500A" },
  error: { fontSize: 15, color: "#A32D2D" },
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#DDDCD3", borderRadius: 14, padding: 18, gap: 12 },
  controls: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  input: { minWidth: 150, borderWidth: 1, borderColor: "#CCC", borderRadius: 9, padding: 10, fontSize: 16 },
  secondary: { borderWidth: 1, borderColor: "#A6BB92", borderRadius: 10, padding: 12, alignItems: "center" },
  button: { backgroundColor: "#27500A", borderRadius: 10, padding: 13, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "800", fontSize: 16 },
});
