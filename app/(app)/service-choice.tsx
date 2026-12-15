import { useState } from "react";
import { useRouter } from "expo-router";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { httpsCallable } from "firebase/functions";
import { signOut } from "firebase/auth";
import { auth, functions, servicePlansV2Enabled } from "../../lib/firebase";
import { clearOwnerReturn } from "../../lib/ownerReturn";
import { consumeUcrAfterSignup } from "../../lib/afterSignup";
import { useManagedSupportAvailability } from "../../lib/useManagedSupportAvailability";

/** First account choice: free tracking or one paid-help checkout. */
export default function ServiceChoice() {
  const router = useRouter();
  const managedAvailable = useManagedSupportAvailability();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const switchAccount = async () => {
    if (working) return;
    setWorking(true); setError("");
    try {
      clearOwnerReturn();
      await signOut(auth);
      router.replace("/(auth)/login");
    } catch {
      setError("Could not sign out. Please try again.");
      setWorking(false);
    }
  };
  const chooseSelfManaged = async () => {
    if (working) return;
    setWorking(true); setError("");
    try {
      if (servicePlansV2Enabled) {
        await httpsCallable(functions, "activateFreeTracking")({});
        router.replace(consumeUcrAfterSignup() ? "/(app)/ucr-service" as any : "/(app)/dashboard");
      } else {
        const current = await httpsCallable<Record<string, never>, { quote: { status?: string; signupQuote?: boolean } | null }>(
          functions, "getManagedServiceQuote")({});
        if (current.data.quote?.signupQuote && ["quoted", "accepted"].includes(current.data.quote.status || ""))
          await httpsCallable(functions, "withdrawManagedServiceQuote")({});
        router.replace("/(app)/subscription-required");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change your signup choice. Please try again.");
    } finally { setWorking(false); }
  };
  const choosePaid = async (plan: "assisted" | "managed") => {
    if (working) return;
    setWorking(true); setError("");
    try {
      await httpsCallable(functions, "activateFreeTracking")({});
      consumeUcrAfterSignup();
      router.replace({ pathname: "/(app)/service-plan" as any, params: { plan, from: "choice" } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the plan choice. Please try again.");
    } finally { setWorking(false); }
  };
  const chooseFreeWithSetup = async () => {
    if (working) return;
    setWorking(true); setError("");
    try {
      await httpsCallable(functions, "activateFreeTracking")({});
      consumeUcrAfterSignup();
      router.replace({ pathname: "/(app)/service-plan" as any, params: { setup: "offer", from: "choice" } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open account setup. Please try again.");
    } finally { setWorking(false); }
  };
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.card}>
      {Platform.OS === "web" && <Pressable accessibilityRole="button" onPress={() => router.replace("/(onboarding)/company")}>
        <Text style={styles.accountLink}>‹ Edit company details</Text>
      </Pressable>}
      <Text style={styles.eyebrow}>SET UP YOUR ACCOUNT</Text>
      <Text style={styles.title}>{servicePlansV2Enabled || managedAvailable ? "How would you like to manage your deadlines?" : "Start tracking your deadlines"}</Text>
      <Text style={styles.body}>{servicePlansV2Enabled ? "Use the free app yourself or choose paid help. You will see the full price before checkout." : managedAvailable ? "You can use the app yourself or have We Heart Paperwork help manage the areas you choose. You will see the full price before one checkout." : "Use the dashboard, reminders, and records to keep your company, drivers, and equipment organized."}</Text>
      <View style={styles.freeChoices}>
        <Text style={styles.optionTitle}>{servicePlansV2Enabled ? "Free app · manage it yourself" : "Track it myself"}</Text>
        <Text style={styles.body}>{servicePlansV2Enabled
          ? "Your dashboard, records, and reminders are free. Choose whether you want help entering your starting information."
          : "Use the dashboard, reminders and records yourself. Start with the 14-day app trial."}</Text>
        <Pressable accessibilityRole="button" style={styles.option} disabled={working}
          onPress={() => void chooseSelfManaged()}>
          <Text style={styles.optionTitle}>{servicePlansV2Enabled ? "Start free · set it up myself" : "Start app trial"}</Text>
          <Text style={styles.body}>{servicePlansV2Enabled ? "$0 · no card required. You enter and maintain your own dates and records." : "Continue to the app trial checkout."}</Text>
        </Pressable>
        {servicePlansV2Enabled && Platform.OS === "web" && <Pressable accessibilityRole="button" style={styles.option} disabled={working}
          onPress={() => void chooseFreeWithSetup()}>
          <Text style={styles.optionTitle}>Free app + setup help · $99 once</Text>
          <Text style={styles.body}>We contact you to collect and enter your starting company, driver, and equipment information. Outside records and filing fees may cost extra. No monthly charge; you manage it afterward.</Text>
        </Pressable>}
      </View>
      {servicePlansV2Enabled && Platform.OS === "web" && <Pressable accessibilityRole="button" style={styles.option} disabled={working}
        onPress={() => void choosePaid("assisted")}>
        <Text style={styles.optionTitle}>Get Assisted Tracking</Text>
        <Text style={styles.body}>You maintain records. We watch deadlines, alert you by service text or phone, and email filing instructions. Outside records and filing fees may cost extra. From $19/month plus one-time $99 setup.</Text>
      </Pressable>}
      {(servicePlansV2Enabled || managedAvailable) && (!servicePlansV2Enabled || Platform.OS === "web") && <Pressable accessibilityRole="button" style={styles.option} disabled={working}
        onPress={() => servicePlansV2Enabled ? void choosePaid("managed")
          : router.replace("/(app)/managed-tracking" as any)}>
        <Text style={styles.optionTitle}>Have us manage deadlines</Text>
        <Text style={styles.body}>{servicePlansV2Enabled
          ? "We maintain verified tracking records, prepare next steps, and follow up. You complete or authorize filings; outside records and filing fees may cost extra. From $48/month plus one-time $99 setup."
          : "Choose Company, Driver and Fleet support. See your exact app and managed price together. Managed signup has no trial."}</Text>
      </Pressable>}
      {Platform.OS !== "web" && !servicePlansV2Enabled && <Text style={styles.body}>Complete your company subscription setup at weheartpaperwork.com, then sign in here.</Text>}
      {Platform.OS === "web" && <View style={styles.accountChoice}>
        <Text style={styles.accountText}>Signed in as {auth.currentUser?.email || "your account"}</Text>
        <Pressable accessibilityRole="button" disabled={working} onPress={() => void switchAccount()}>
          <Text style={styles.accountLink}>Use a different account</Text>
        </Pressable>
      </View>}
      {!!error && <Text style={styles.body}>{error}</Text>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "#F8F7F2" },
  card: { width: "100%", maxWidth: 660, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#DDDCD3", borderRadius: 18, padding: 24, gap: 14 },
  eyebrow: { color: "#27500A", fontWeight: "800", letterSpacing: 1 },
  title: { color: "#1A1915", fontSize: 30, fontWeight: "800", lineHeight: 37 },
  body: { color: "#55554F", fontSize: 16, lineHeight: 23 },
  option: { borderWidth: 1, borderColor: "#A6BB92", borderRadius: 14, padding: 18, gap: 5 },
  freeChoices: { borderWidth: 1, borderColor: "#A6BB92", borderRadius: 14, padding: 18, gap: 10 },
  optionTitle: { color: "#27500A", fontSize: 19, fontWeight: "800" },
  accountChoice: { borderTopWidth: 1, borderTopColor: "#DDDCD3", paddingTop: 16, gap: 6 },
  accountText: { color: "#55554F", fontSize: 14 },
  accountLink: { color: "#27500A", fontSize: 15, fontWeight: "700" },
});
