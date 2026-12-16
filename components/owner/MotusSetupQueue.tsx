import { httpsCallable } from "firebase/functions";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { functions } from "../../lib/firebase";

type Order = { id: string; companyName: string; contactName: string; email: string; phone: string; issue: string;
  usdot: string; status: string; note?: string; createdAt: number | null };

export default function MotusSetupQueue() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const load = async () => {
    setBusy(true); setMessage("");
    try {
      const result = await httpsCallable<unknown, { orders: Order[] }>(functions, "listMotusSetupOrders")({});
      setOrders(result.data.orders.filter(row => ["paid", "contacted", "complete", "refunded", "payment_issue"].includes(row.status)));
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not load Motus setup requests."); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (open) void load(); }, [open]);
  const update = async (orderId: string, status: "contacted" | "complete") => {
    setBusy(true); setMessage("");
    try {
      await httpsCallable(functions, "updateMotusSetupOrder")({ orderId, status, note: notes[orderId] || "" });
      await load();
      setMessage(`Motus setup ${status} saved.`);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not save the update."); }
    finally { setBusy(false); }
  };
  return <View style={{ gap: 12, paddingVertical: 18 }}>
    <Pressable onPress={() => setOpen(!open)}><Text style={{ color: "#27500A", fontSize: 19, fontWeight: "800" }}>{open ? "Hide" : "Open"} $49 Motus setup requests ›</Text></Pressable>
    {open && <>
      <Text style={{ color: "#444", fontSize: 16 }}>One-time guidance only. Customers keep their own credentials and finish official verification and certifications.</Text>
      <Pressable disabled={busy} onPress={() => void load()}><Text style={{ color: "#27500A", fontWeight: "700" }}>{busy ? "Refreshing…" : "Refresh Motus requests"}</Text></Pressable>
      {!!message && <Text accessibilityRole="alert" style={{ color: "#333" }}>{message}</Text>}
      {!orders.length && !busy && <Text>No Motus setup requests yet.</Text>}
      {orders.map(row => <View key={row.id} style={{ backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#ddd", padding: 16, gap: 8 }}>
        <Text style={{ fontSize: 18, fontWeight: "800" }}>{row.companyName} · {row.status.replace(/_/g, " ")}</Text>
        <Text>{row.contactName} · {row.email} · {row.phone}</Text>
        <Text>USDOT: {row.usdot || "not provided"}</Text>
        <Text>Problem: {row.issue?.replace(/_/g, " ") || "not provided"}</Text>
        {!!row.note && <Text>Last note: {row.note}</Text>}
        {["paid", "contacted"].includes(row.status) && <>
          <TextInput style={{ borderWidth: 1, borderColor: "#bbb", padding: 10, borderRadius: 8 }} placeholder="Contact or completion note (required)" value={notes[row.id] || ""} onChangeText={value => setNotes(previous => ({ ...previous, [row.id]: value }))} multiline />
          <Pressable disabled={busy} onPress={() => void update(row.id, "contacted")}><Text style={{ color: "#27500A", fontWeight: "700" }}>Log customer contact</Text></Pressable>
          <Pressable disabled={busy} onPress={() => void update(row.id, "complete")}><Text style={{ color: "#27500A", fontWeight: "700" }}>Mark guided setup complete</Text></Pressable>
        </>}
      </View>)}
    </>}
  </View>;
}
