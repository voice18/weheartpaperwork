import { useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { auth, functions } from "../../lib/firebase";

type Order = { id: string; carrierId: string; year: number; usdot: string; companyName: string;
  customerEntityType: string; customerVehicleEstimate: number | null;
  contactEmail: string; status: string; vehicleCount: number | null; officialFeeCents: number | null;
  serviceFeeCents: number | null; totalCents: number | null; actionNeeded: string;
  confirmationNumber: string; receiptUrl: string };
const money = (value: number | null) => value === null ? "—" : `$${(value / 100).toFixed(2)}`;
export default function OwnerUcr() {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [count, setCount] = useState<Record<string, string>>({});
  const [entityType, setEntityType] = useState<Record<string, "carrier" | "broker_leasing">>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [source, setSource] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<Record<string, string>>({});
  const [delivery, setDelivery] = useState<Record<string, string>>({});
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const load = async () => {
    setBusy("refresh"); setMessage("");
    try {
      const result = await httpsCallable<Record<string, never>, { orders: Order[] }>(functions, "listUcrOrders")({});
      setOrders(result.data.orders);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not load the UCR queue."); }
    finally { setBusy(""); }
  };
  useEffect(() => { void load(); }, []);
  const review = async (row: Order, outcome: string) => {
    setBusy(row.id); setMessage("");
    try {
      await httpsCallable(functions, "reviewUcrOrder")({ carrierId: row.carrierId, year: row.year,
        outcome, vehicleCount: count[row.id] ?? (row.vehicleCount === null ? "" : String(row.vehicleCount)),
        entityType: entityType[row.id] || "", actionNeeded: notes[row.id] || "", verificationSource: source[row.id] || "" });
      await load(); setMessage(`${row.companyName}: review saved.`);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not save the review."); }
    finally { setBusy(""); }
  };
  const complete = async (row: Order) => {
    setBusy(row.id); setMessage("");
    try {
      await httpsCallable(functions, "completeUcrFiling")({ carrierId: row.carrierId, year: row.year,
        confirmationNumber: confirmation[row.id] || "", receiptUrl: receipt[row.id] || "",
        receiptDelivery: delivery[row.id] || "",
        receiptUsdot: row.usdot, receiptYear: row.year, verified: verified[row.id] === true });
      await load(); setMessage(`${row.companyName}: official filing confirmation recorded.`);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not record the filing."); }
    finally { setBusy(""); }
  };
  const setFilingStatus = async (row: Order, status: "filing" | "paid_action_needed") => {
    setBusy(row.id); setMessage("");
    try {
      await httpsCallable(functions, "updateUcrFilingStatus")({ carrierId: row.carrierId,
        year: row.year, status, actionNeeded: notes[row.id] || "" });
      await load(); setMessage(`${row.companyName}: filing status saved.`);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not update the filing status."); }
    finally { setBusy(""); }
  };
  const reopen = async (row: Order) => {
    setBusy(row.id); setMessage("");
    try {
      await httpsCallable(functions, "reopenRefundedUcrOrder")({ carrierId: row.carrierId, year: row.year });
      await load(); setMessage(`${row.companyName}: refunded order reopened for review.`);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not reopen the refunded request."); }
    finally { setBusy(""); }
  };
  return <ScrollView contentContainerStyle={styles.page}><View style={styles.main}>
    <Pressable onPress={() => router.replace("/(app)/owner-service-plans" as any)}><Text style={styles.link}>‹ Owner plans</Text></Pressable>
    <Text style={styles.title}>UCR filing requests</Text>
    <Text style={styles.body}>Signed in as {auth.currentUser?.email || "owner"}. Verify each request in the official UCR system before quoting. A paid request is the filing task. Submit the filing manually, then enter the official confirmation.</Text>
    <Pressable onPress={() => void load()} disabled={!!busy}><Text style={styles.link}>Refresh requests</Text></Pressable>
    {!!message && <Text accessibilityRole="alert" style={styles.body}>{message}</Text>}
    {!orders.length && !busy && <Text style={styles.body}>No UCR requests yet.</Text>}
    {orders.map(row => <View style={styles.card} key={row.id}>
      <Text style={styles.heading}>{row.companyName} · {row.year}</Text>
      <Text style={styles.body}>USDOT {row.usdot} · {row.contactEmail}</Text>
      <Text style={styles.body}>Customer said: {row.customerEntityType.replace(/_/g, " ") || "not provided"} · {row.customerVehicleEstimate === null ? "vehicle count unknown" : `${row.customerVehicleEstimate} power units estimated`}. Verify before quoting.</Text>
      <Text style={styles.body}>Status: {row.status.replace(/_/g, " ")}</Text>
      {row.status === "payment_issue" && <Text style={styles.body}>Payment changed or was partly refunded. Pause filing and resolve billing with the customer.</Text>}
      {row.status === "refunded" && <>
        <Text style={styles.body}>Payment fully refunded. Filing is paused. Reopen for a new verified quote if the customer still wants us to file.</Text>
        <Pressable disabled={!!busy} onPress={() => void reopen(row)}><Text style={styles.link}>Reopen refunded request</Text></Pressable>
      </>}
      {["review", "needs_information", "quoted", "already_registered", "not_required"].includes(row.status) && <>
        <Text style={styles.body}>Check eligibility, existing registration, carrier identity and UCR vehicle bracket in the official portal. Do not quote a company already registered for this year.</Text>
        <Pressable onPress={() => void Linking.openURL("https://permitting.ucr.gov/")}><Text style={styles.link}>Open UCR Permitting Site ›</Text></Pressable>
        <Text style={styles.label}>Verified UCR entity type</Text>
        <Pressable onPress={() => setEntityType({ ...entityType, [row.id]: "carrier" })}>
          <Text style={styles.body}>{entityType[row.id] === "carrier" ? "◉" : "○"} Carrier or freight forwarder operating vehicles</Text>
        </Pressable>
        <Pressable onPress={() => setEntityType({ ...entityType, [row.id]: "broker_leasing" })}>
          <Text style={styles.body}>{entityType[row.id] === "broker_leasing" ? "◉" : "○"} Broker or leasing company</Text>
        </Pressable>
        {entityType[row.id] !== "broker_leasing" && <>
          <Text style={styles.label}>Verified UCR power-unit count</Text>
          <TextInput keyboardType="number-pad" style={styles.input} value={count[row.id] ?? (row.vehicleCount === null ? "" : String(row.vehicleCount))}
            onChangeText={value => setCount({ ...count, [row.id]: value })} placeholder="0, 1, 2…" />
        </>}
        <Text style={styles.label}>One detail needed from customer</Text>
        <TextInput style={styles.input} value={notes[row.id] || ""} onChangeText={value => setNotes({ ...notes, [row.id]: value })}
          placeholder="Use only for Needs information" />
        <Text style={styles.label}>Where did you verify eligibility and registration status?</Text>
        <TextInput style={styles.input} value={source[row.id] || ""} onChangeText={value => setSource({ ...source, [row.id]: value })}
          placeholder="Official UCR NRS record checked on…" />
        <Pressable disabled={!!busy} onPress={() => void review(row, "quote")}><Text style={styles.link}>Publish verified price</Text></Pressable>
        <Pressable disabled={!!busy} onPress={() => void review(row, "needs_information")}><Text style={styles.link}>Ask for information</Text></Pressable>
        <Pressable disabled={!!busy} onPress={() => void review(row, "already_registered")}><Text style={styles.link}>Already registered · close without payment</Text></Pressable>
        <Pressable disabled={!!busy} onPress={() => void review(row, "not_required")}><Text style={styles.link}>Not required · close without payment</Text></Pressable>
      </>}
      {row.status === "quoted" && <Text style={styles.body}>Published quote: official {money(row.officialFeeCents)} + WHP {money(row.serviceFeeCents)} = {money(row.totalCents)}. Waiting for authorization and payment.</Text>}
      {["paid", "filing", "paid_action_needed"].includes(row.status) && <>
        <Text style={styles.label}>Payment received · file through UCR</Text>
        <Text style={styles.body}>Official fee: {money(row.officialFeeCents)}. WHP service: {money(row.serviceFeeCents)}. Match the filing to USDOT {row.usdot} and {row.year} before closing this task.</Text>
        {row.status === "paid" && <Pressable disabled={!!busy} onPress={() => void setFilingStatus(row, "filing")}><Text style={styles.link}>Mark filing in progress</Text></Pressable>}
        {row.status === "paid_action_needed" && <Text style={styles.body}>Customer detail needed: {row.actionNeeded}</Text>}
        {row.status === "paid_action_needed" && <Pressable disabled={!!busy} onPress={() => void setFilingStatus(row, "filing")}><Text style={styles.link}>Detail received · resume filing</Text></Pressable>}
        <Text style={styles.label}>If filing is blocked, what one detail do you need?</Text>
        <TextInput style={styles.input} value={notes[row.id] || ""} onChangeText={value => setNotes({ ...notes, [row.id]: value })}
          placeholder="Specific missing or mismatched detail" />
        <Pressable disabled={!!busy} onPress={() => void setFilingStatus(row, "paid_action_needed")}><Text style={styles.link}>Request that detail from customer</Text></Pressable>
        {row.status !== "paid_action_needed" && <>
        <Text style={styles.label}>Official UCR confirmation number</Text>
        <TextInput style={styles.input} value={confirmation[row.id] || ""} onChangeText={value => setConfirmation({ ...confirmation, [row.id]: value })} />
        <Text style={styles.label}>Official ucr.gov receipt link, if available</Text>
        <TextInput style={styles.input} value={receipt[row.id] || ""} onChangeText={value => setReceipt({ ...receipt, [row.id]: value })} />
        <Text style={styles.label}>If no public receipt link, how was the official receipt delivered?</Text>
        <TextInput style={styles.input} value={delivery[row.id] || ""} onChangeText={value => setDelivery({ ...delivery, [row.id]: value })}
          placeholder="Sent by email to customer on…" />
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!verified[row.id] }}
          onPress={() => setVerified({ ...verified, [row.id]: !verified[row.id] })}>
          <Text style={styles.body}>{verified[row.id] ? "☑" : "☐"} I checked the official UCR receipt for USDOT {row.usdot} and {row.year}.</Text>
        </Pressable>
        <Pressable disabled={!!busy} onPress={() => void complete(row)}><Text style={styles.link}>Record completed filing</Text></Pressable>
        </>}
      </>}
      {row.status === "registered" && <Text style={styles.body}>Registered · confirmation {row.confirmationNumber}</Text>}
    </View>)}
  </View></ScrollView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, alignItems: "center", backgroundColor: "#F8F7F2", padding: 20 },
  main: { width: "100%", maxWidth: 850, gap: 16 }, title: { fontSize: 30, fontWeight: "800", color: "#1A1915" },
  heading: { fontSize: 21, fontWeight: "800", color: "#27500A" }, body: { fontSize: 16, lineHeight: 24, color: "#333" },
  label: { fontSize: 16, fontWeight: "700", color: "#27500A" }, link: { fontSize: 16, color: "#27500A", fontWeight: "800" },
  card: { backgroundColor: "white", borderRadius: 14, borderWidth: 1, borderColor: "#DDDCD3", padding: 20, gap: 12 },
  input: { borderWidth: 1, borderColor: "#AAA", padding: 11, borderRadius: 8, fontSize: 16 } });
