import { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { functions } from "../../lib/firebase";
import { SUPPORT_EMAIL } from "../../lib/contact";

type Order = { year: number; usdot: string; companyName: string; status: string;
  entityType: string;
  customerEntityType: string; customerVehicleEstimate: number | null;
  vehicleCount: number | null; officialFeeCents: number | null; serviceFeeCents: number | null;
  totalCents: number | null; actionNeeded: string; confirmationNumber: string; receiptUrl: string };
const money = (cents: number | null) => cents === null ? "—" : `$${(cents / 100).toFixed(2)}`;
const disclosure = "This website is not affiliated with the Unified Carrier Registration Plan. This website is operated by a private company that provides a private registration service for an additional fee. You are not required to use this site to register with the UCR Plan. You may register directly with the UCR Plan at www.ucr.gov.";

export default function UcrService() {
  const router = useRouter();
  const params = useLocalSearchParams<{ checkout?: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [dot, setDot] = useState("");
  const [entityType, setEntityType] = useState<"carrier" | "broker_leasing" | "not_sure" | "">("");
  const [vehicleEstimate, setVehicleEstimate] = useState("");
  const [signer, setSigner] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = async () => {
    setWorking(true); setError("");
    try {
      const result = await httpsCallable<{ year: number }, { order: Order | null }>(functions, "getUcrOrder")({ year: 2027 });
      setOrder(result.data.order);
      if (result.data.order) setDot(result.data.order.usdot);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load your UCR request."); }
    finally { setWorking(false); }
  };
  useEffect(() => { void refresh(); }, []);
  const submit = async () => {
    setWorking(true); setError(""); setNotice("");
    try {
      const result = await httpsCallable<{ year: number; usdot: string; entityType: string; vehicleEstimate: string }, { order: Order }>(functions, "requestUcrFiling")({
        year: 2027, usdot: dot, entityType, vehicleEstimate });
      setOrder(result.data.order);
      setNotice("Request saved. We will verify the carrier, registration status, and official fee before showing a payment quote.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save your request."); }
    finally { setWorking(false); }
  };
  const checkout = async () => {
    setWorking(true); setError("");
    try {
      const result = await httpsCallable<{ year: number; signer: string; authorized: boolean; origin: string }, { url: string }>(
        functions, "createUcrCheckout")({ year: 2027, signer, authorized,
          origin: Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "" });
      if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign(result.data.url);
      else await Linking.openURL(result.data.url);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open checkout."); setWorking(false); }
  };
  const status = order?.status;
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.card}>
      <Pressable onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.link}>‹ Dashboard</Text></Pressable>
      <Text style={styles.title}>File my 2027 UCR</Text>
      <Text style={styles.body}>Give us your USDOT number. We check whether you need to register, whether 2027 is already filed, and the official fee. You approve the exact price before payment. After payment, we file manually and give you the confirmation.</Text>
      <Text style={styles.disclosure}>{disclosure}</Text>
      <Text style={styles.label}>USDOT number</Text>
      <TextInput accessibilityLabel="USDOT number" keyboardType="number-pad" style={styles.input} value={dot} onChangeText={setDot} editable={!order && !working} placeholder="Numbers only" />
      {!order && <>
        <Text style={styles.label}>What kind of company is this?</Text>
        {([ ["carrier", "Carrier or freight forwarder operating vehicles"], ["broker_leasing", "Broker or leasing company"], ["not_sure", "Not sure"] ] as const).map(([value, label]) =>
          <Pressable key={value} onPress={() => setEntityType(value)}><Text style={styles.body}>{entityType === value ? "◉" : "○"} {label}</Text></Pressable>)}
        {entityType === "carrier" && <>
          <Text style={styles.label}>How many UCR-counted power units? (optional)</Text>
          <TextInput accessibilityLabel="Estimated UCR vehicle count" keyboardType="number-pad" style={styles.input}
            value={vehicleEstimate} onChangeText={setVehicleEstimate} placeholder="Leave blank if unsure" />
          <Text style={styles.body}>Do not include trailers. We will verify the count used by UCR before quoting.</Text>
        </>}
      </>}
      {!order && <Pressable style={styles.button} disabled={working} onPress={() => void submit()}><Text style={styles.buttonText}>{working ? "Saving…" : "Request UCR review"}</Text></Pressable>}
      {order && <View style={styles.status}>
        <Text style={styles.label}>2027 request · {order.companyName}</Text>
        {status === "review" && <Text style={styles.body}>We have your request. We are checking UCR applicability, registration status, and the fee. No payment has been taken.</Text>}
        {status === "needs_information" && <>
          <Text style={styles.body}>We need one detail before quoting: {order.actionNeeded}</Text>
          <Pressable onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`2027 UCR request · USDOT ${order.usdot}`)}`)}>
            <Text style={styles.link}>Reply to our team with this detail</Text>
          </Pressable>
        </>}
        {status === "already_registered" && <Text style={styles.body}>Our review found 2027 registration already recorded. No payment is needed here. Contact us if this looks wrong.</Text>}
        {status === "not_required" && <Text style={styles.body}>Our review found this company does not need this UCR filing. No payment is needed here. Contact us if this looks wrong.</Text>}
        {status === "quoted" && <>
          <Text style={styles.body}>{order.entityType === "broker_leasing" ? "Verified broker or leasing-company fee." : `Verified vehicle bracket: ${order.vehicleCount} vehicles.`} Review the separate fees before you authorize us to file.</Text>
          <Text style={styles.label}>Official 2027 UCR fee: {money(order.officialFeeCents)}</Text>
          <Text style={styles.label}>WHP filing service: {money(order.serviceFeeCents)}</Text>
          <Text style={styles.label}>Total one-time payment: {money(order.totalCents)}</Text>
          <Pressable onPress={() => void Linking.openURL("https://plan.ucr.gov/fee-brackets/")}><Text style={styles.link}>Check the official 2027 UCR fee schedule</Text></Pressable>
          <Text style={styles.body}>The official fee is paid to UCR when we submit your registration. If the verified filing details differ, we will contact you before filing.</Text>
          <Text style={styles.label}>Your name and authority to file</Text>
          <TextInput accessibilityLabel="Name of authorized signer" style={styles.input} value={signer} onChangeText={setSigner} placeholder="Full name" />
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: authorized }} onPress={() => setAuthorized(!authorized)}>
            <Text style={styles.body}>{authorized ? "☑" : "☐"} I am authorized to act for this company and authorize We Heart Paperwork to submit its 2027 UCR registration using the verified information above.</Text>
          </Pressable>
          <Pressable style={styles.button} disabled={working || !authorized || signer.trim().length < 2} onPress={() => void checkout()}><Text style={styles.buttonText}>Continue to secure checkout</Text></Pressable>
        </>}
        {status === "paid" && <Text style={styles.body}>Payment received. We are preparing your UCR registration. We will contact you if any filing detail needs correction.</Text>}
        {status === "refunded" && <Text style={styles.body}>Your UCR payment was refunded. Filing is paused. Contact us if you still want this registration filed.</Text>}
        {status === "payment_issue" && <Text style={styles.body}>Your UCR payment changed. Filing is paused while we resolve billing with you.</Text>}
        {status === "filing" && <Text style={styles.body}>Filing in progress. We are submitting your 2027 registration through the official UCR portal.</Text>}
        {status === "paid_action_needed" && <>
          <Text style={styles.body}>Action needed to finish your filing: {order.actionNeeded}</Text>
          <Pressable onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`2027 UCR filing · USDOT ${order.usdot}`)}`)}>
            <Text style={styles.link}>Send this detail to our team</Text>
          </Pressable>
        </>}
        {status === "registered" && <>
          <Text style={styles.body}>2027 UCR registration recorded. Confirmation: {order.confirmationNumber}</Text>
          {order.receiptUrl ? <Pressable onPress={() => void Linking.openURL(order.receiptUrl)}><Text style={styles.link}>Open official UCR receipt</Text></Pressable> :
            <Text style={styles.body}>We sent the official receipt separately. Contact us if you have not received it.</Text>}
        </>}
      </View>}
      {params.checkout === "returned" && status === "quoted" && <Text style={styles.body}>Checkout returned. Payment confirmation may take a moment; refresh below. Do not pay again.</Text>}
      {!!notice && <Text style={styles.body}>{notice}</Text>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {order && <Pressable disabled={working} onPress={() => void refresh()}><Text style={styles.link}>{working ? "Refreshing…" : "Refresh request status"}</Text></Pressable>}
      <Text style={styles.body}>Questions or a correction? Email {SUPPORT_EMAIL}.</Text>
      <Pressable onPress={() => void Linking.openURL("https://www.ucr.gov/")}><Text style={styles.link}>Register directly at the official UCR site</Text></Pressable>
    </View>
  </ScrollView>;
}
const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", padding: 20, backgroundColor: "#F8F7F2" },
  card: { width: "100%", maxWidth: 750, backgroundColor: "white", borderWidth: 1, borderColor: "#DDDCD3", borderRadius: 18, padding: 24, gap: 14 },
  title: { color: "#1A1915", fontSize: 30, fontWeight: "800" }, body: { color: "#333", fontSize: 16, lineHeight: 24 },
  label: { color: "#27500A", fontSize: 17, fontWeight: "700" }, input: { borderWidth: 1, borderColor: "#AAA", borderRadius: 9, padding: 12, fontSize: 17 },
  button: { backgroundColor: "#27500A", borderRadius: 10, padding: 15, alignItems: "center" }, buttonText: { color: "white", fontWeight: "800", fontSize: 17 },
  status: { borderTopWidth: 1, borderColor: "#DDDCD3", paddingTop: 15, gap: 12 }, link: { color: "#27500A", fontSize: 16, fontWeight: "700" },
  disclosure: { color: "#333", fontSize: 16, lineHeight: 24, marginTop: 12 }, error: { color: "#A22", fontSize: 15 },
});
