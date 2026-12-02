import { useCallback, useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { functions, isStaging, servicePlansV2Enabled } from "../../lib/firebase";

type Driver = { id: string; name: string };
type Order = { id: string; driverId: string; driverName: string; status: string };
type Result = { drivers: Driver[]; orders: Order[] };

export default function DqFileSetup() {
  const router = useRouter();
  const { checkout, driverId } = useLocalSearchParams<{ checkout?: string; driverId?: string }>();
  const [data, setData] = useState<Result | null>(null);
  const [selected, setSelected] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await httpsCallable<Record<string, never>, Result>(functions, "listDqFileOrdersV2")({});
      setData(response.data);
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load drivers."); }
  }, []);
  useEffect(() => { if (servicePlansV2Enabled) void load(); }, [load]);
  useEffect(() => {
    if (checkout !== "success" || data?.orders.some(order => order.driverId === driverId &&
        ["paid", "complete"].includes(order.status))) return;
    const timer = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(timer);
  }, [checkout, driverId, data?.orders, load]);
  const purchase = async () => {
    if (!selected || working) return;
    setWorking(true); setMessage("");
    try {
      const response = await httpsCallable<{ driverId: string; returnOrigin: string }, { url: string }>(
        functions, "createDqFileCheckoutV2")({ driverId: selected, returnOrigin: window.location.origin });
      if (!response.data.url.startsWith("https://checkout.stripe.com/") ||
          !response.data.url.includes(isStaging ? "cs_test_" : "cs_live_"))
        throw new Error("Checkout payment mode does not match this site.");
      window.location.assign(response.data.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not open checkout.");
      setWorking(false);
    }
  };
  if (!servicePlansV2Enabled || Platform.OS !== "web") return <View style={styles.page}>
    <Text>DQ-file orders are available on the website.</Text></View>;
  const pending = data?.orders.some(order => order.status === "checkout_open");
  const selectedOrder = data?.orders.find(order => order.driverId === selected);
  return <ScrollView contentContainerStyle={styles.page}><View style={styles.card}>
    <Pressable onPress={() => router.replace("/(app)/settings" as any)}><Text style={styles.link}>‹ Settings</Text></Pressable>
    <Text style={styles.title}>Driver qualification file preparation</Text>
    <Text style={styles.body}>Choose a driver already on your dashboard. We will contact you about the records needed to prepare that driver's DQ file. The $99 one-time price covers our preparation work, not outside records or filing fees. MVRs, medical exams or verification, and other third-party services may cost extra. We will explain any outside cost before you order it. Your monthly plan does not change.</Text>
    {checkout === "cancel" && <Text style={styles.body}>Checkout was canceled. No DQ-file order was purchased.</Text>}
    {checkout === "success" && <Text style={styles.body}>{data?.orders.some(order => order.driverId === driverId &&
      (order.status === "paid" || order.status === "complete"))
      ? "Payment received. We will contact you about the next steps."
      : "Confirming your payment. Do not pay again; this page updates when confirmation arrives."}</Text>}
    {!data && <Text style={styles.body}>Loading your active drivers…</Text>}
    {data?.drivers.length === 0 && <Text style={styles.body}>Add an active driver to your dashboard before ordering a DQ file.</Text>}
    {data?.drivers.map(driver => {
      const order = data.orders.find(row => row.driverId === driver.id);
      return <Pressable key={driver.id} style={[styles.choice, selected === driver.id && styles.selected]}
        disabled={order?.status === "paid" || order?.status === "complete"} onPress={() => setSelected(driver.id)}>
        <Text style={styles.heading}>{driver.name}</Text>
        <Text style={styles.body}>{order ? order.status === "complete" ? "Preparation complete"
          : order.status === "paid" ? "Paid · preparation pending"
          : "Checkout open · complete or cancel that checkout first"
          : selected === driver.id ? "Selected · $99 once" : "Select this driver"}</Text>
      </Pressable>;
    })}
    {!!selected && selectedOrder?.status !== "paid" && selectedOrder?.status !== "complete" &&
      <Pressable style={styles.button} disabled={working} onPress={() => void purchase()}>
      <Text style={styles.buttonText}>{working ? "Opening secure checkout…" : "Continue to secure $99 checkout"}</Text>
    </Pressable>}
    {pending && <Text style={styles.body}>An earlier DQ-file checkout is open. Selecting its driver resumes the same checkout.</Text>}
    <Pressable onPress={() => void load()}><Text style={styles.link}>Refresh order status</Text></Pressable>
    {!!message && <Text style={styles.error}>{message}</Text>}
  </View></ScrollView>;
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", padding: 20, backgroundColor: "#F8F7F2" },
  card: { width: "100%", maxWidth: 700, padding: 24, borderRadius: 18,
    borderWidth: 1, borderColor: "#DDDCD3", backgroundColor: "white", gap: 14 },
  title: { fontSize: 28, fontWeight: "800", color: "#1A1915" },
  heading: { fontSize: 18, fontWeight: "700", color: "#27500A" },
  body: { color: "#3E3E39", fontSize: 15, lineHeight: 21 },
  link: { color: "#27500A", fontWeight: "700", fontSize: 16 },
  choice: { borderWidth: 1, borderColor: "#C4D1B4", borderRadius: 12, padding: 14, gap: 3 },
  selected: { borderColor: "#27500A", backgroundColor: "#EEF4E8" },
  button: { padding: 16, borderRadius: 12, backgroundColor: "#27500A", alignItems: "center" },
  buttonText: { color: "white", fontWeight: "800", fontSize: 16 },
  error: { color: "#B03826" },
});
