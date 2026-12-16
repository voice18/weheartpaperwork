import Head from "expo-router/head";
import { useLocalSearchParams } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import PublicHeader from "../components/public/PublicHeader";
import PublicFooter from "../components/public/PublicFooter";
import { functions } from "../lib/firebase";

export default function MotusSetupPage() {
  const params = useLocalSearchParams<{ checkout?: string; order?: string }>();
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [usdot, setUsdot] = useState("");
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const refresh = async () => {
    if (!params.order) return;
    setBusy(true); setError("");
    try {
      const result = await httpsCallable<{ orderId: string }, { status: string }>(functions, "getMotusSetupStatus")({ orderId: params.order });
      setStatus(result.data.status);
    } catch { setError("We could not check your payment yet. Please try again."); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (params.checkout === "returned" && params.order) void refresh(); }, [params.checkout, params.order]);
  const checkout = async () => {
    setBusy(true); setError("");
    try {
      const returnOrigin = typeof window === "undefined" ? "" : window.location.origin;
      const result = await httpsCallable<unknown, { url: string }>(functions, "createMotusSetupCheckout")({
        companyName, contactName, email, phone, usdot, issue, returnOrigin,
      });
      await Linking.openURL(result.data.url);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open checkout. Please try again."); }
    finally { setBusy(false); }
  };
  return <>
    <Head>
      <title>Motus USDOT Number Not Showing? Claim Help | We Heart Paperwork</title>
      <meta name="description" content="Can't claim your USDOT number in FMCSA Motus? Check the company official's Login.gov email and the official claim steps. Get personal Motus access help for $49." />
      <link rel="canonical" href="https://weheartpaperwork.com/motus-setup" />
      <meta property="og:title" content="USDOT Number Not Showing in Motus? Login and Claim Help" />
      <meta property="og:description" content="Check the official Motus claim steps or get personal help for $49. Your Motus account itself is free." />
      <meta property="og:url" content="https://weheartpaperwork.com/motus-setup" />
    </Head>
    <ScrollView style={styles.page}><PublicHeader /><View style={styles.main}>
      {params.checkout === "returned" && <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>{status === "paid" || status === "complete" ? "Payment received — we’ll contact you" : status === "refunded" ? "Payment refunded" : "Checking your payment"}</Text>
        <Text style={styles.body}>{status === "paid" || status === "complete" ? "Your Motus help is booked. We’ll contact you to work through your login or USDOT number issue. Your $49 is covered by our money-back guarantee." : status === "refunded" ? "Your $49 payment was refunded." : "Confirmation can take a moment. Please do not check out again."}</Text>
        {!['paid', 'complete', 'refunded'].includes(status) && <Pressable disabled={busy} onPress={() => void refresh()}><Text style={styles.link}>Refresh payment status</Text></Pressable>}
      </View>}
      {params.checkout !== "returned" && <>
      <Text style={styles.eyebrow}>FMCSA MOTUS ACCOUNT HELP</Text>
      <Text accessibilityRole="header" style={styles.title}>Can’t get into Motus or link your USDOT number?</Text>
      <Text style={styles.body}>We help company officials work through Motus login and existing USDOT claim problems. We can guide you through account recovery, checking the correct Login.gov email, and the steps to connect your company. One guided session costs $49. The official Motus account is free.</Text>
      <Text style={styles.guarantee}>Full $49 money-back guarantee.</Text>
      <View style={styles.card}>
        <Text style={styles.heading}>What the $49 covers</Text>
        <Text style={styles.body}>• One scheduled call or guided session to identify where access is stuck.</Text>
        <Text style={styles.body}>• Help checking the company official’s Login.gov email and following the official recovery or claim steps.</Text>
        <Text style={styles.body}>• Guidance while the official links an existing USDOT number to the company account.</Text>
        <Text style={styles.body}>If the problem needs FMCSA or Login.gov support, we’ll help identify the next step. You use your own login and complete identity verification yourself. We never need your password or verification code.</Text>
      </View>
      <Text style={styles.body}>We Heart Paperwork is an independent private service. The official Motus account is free; our $49 fee is for personal help.</Text>
      <Pressable onPress={() => void Linking.openURL("https://motus.dot.gov/")}><Text style={styles.link}>Go directly to the official free Motus site ›</Text></Pressable>
      <Pressable onPress={() => void Linking.openURL("https://www.fmcsa.dot.gov/registration/move-motus")}><Text style={styles.link}>Read FMCSA’s Motus account instructions ›</Text></Pressable>
      <View style={styles.card}>
        <Text style={styles.heading}>USDOT number not showing in Motus?</Text>
        <Text style={styles.body}>1. Have the company official sign in with the same Login.gov email used for that role in the FMCSA Portal. FMCSA says this is needed to claim an existing USDOT number.</Text>
        <Text style={styles.body}>2. Complete Motus identity verification yourself. Then look for the option to claim the existing company record and review its information.</Text>
        <Text style={styles.body}>3. If the USDOT number or claim prompt still does not appear, contact FMCSA through Motus. Only FMCSA can resolve an account or record that its system does not present.</Text>
        <Pressable onPress={() => void Linking.openURL("https://www.fmcsa.dot.gov/sites/fmcsa.dot.gov/files/2026-05/Motus%20How%20to%20Claim%20USDOT%20Number%20Job%20Aid.pdf")}><Text style={styles.link}>FMCSA’s USDOT claim guide ›</Text></Pressable>
        <Pressable onPress={() => void Linking.openURL("https://motus.dot.gov/contact-fmcsa")}><Text style={styles.link}>Contact FMCSA about a missing claim ›</Text></Pressable>
      </View>
      <View style={styles.card}>
        <Text style={styles.heading}>Request Motus access help · $49 once</Text>
        <Text style={styles.body}>We’ll use these details to contact you after payment. You do not need a We Heart Paperwork app account.</Text>
        <TextInput style={styles.input} placeholder="Company name" value={companyName} onChangeText={setCompanyName} autoComplete="organization" />
        <TextInput style={styles.input} placeholder="Your name" value={contactName} onChangeText={setContactName} autoComplete="name" />
        <TextInput style={styles.input} placeholder="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
        <TextInput style={styles.input} placeholder="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" />
        <TextInput style={styles.input} placeholder="USDOT number, if you have one (optional)" value={usdot} onChangeText={setUsdot} keyboardType="number-pad" />
        <Text style={styles.question}>Where are you stuck?</Text>
        {([["cannot_sign_in", "I can’t sign in"], ["cannot_claim_usdot", "I can’t link my USDOT number"], ["new_account", "I need a new account"], ["not_sure", "I’m not sure"]] as const).map(([value, label]) =>
          <Pressable key={value} onPress={() => setIssue(value)} accessibilityRole="radio" accessibilityState={{ checked: issue === value }}>
            <Text style={styles.body}>{issue === value ? "◉" : "○"} {label}</Text>
          </Pressable>)}
        <Pressable style={styles.button} disabled={busy} onPress={() => void checkout()}><Text style={styles.buttonText}>{busy ? "Opening checkout…" : "Continue to secure $49 checkout"}</Text></Pressable>
        {params.checkout === "canceled" && <Text style={styles.body}>Checkout was canceled. No payment was made.</Text>}
      </View>
      <View style={styles.card}>
        <Text style={styles.heading}>Common Motus setup questions</Text>
        <Text style={styles.question}>Is a Motus account free?</Text><Text style={styles.body}>Yes. FMCSA provides the official account free. Our optional $49 charge is for personal setup guidance.</Text>
        <Text style={styles.question}>Can you do Login.gov verification for me?</Text><Text style={styles.body}>No. You complete that step yourself and keep your credentials. We can explain the steps while you work through them.</Text>
        <Text style={styles.question}>I already have a USDOT number. Can you help?</Text><Text style={styles.body}>Yes. We can help identify why the company official cannot claim it and guide the official through the Motus process. FMCSA determines whether the claim succeeds.</Text>
        <Text style={styles.question}>What if my Login.gov email is different from the FMCSA Portal company official’s email?</Text><Text style={styles.body}>FMCSA says the company official should use the same email to claim an existing USDOT number. Check that first. If it cannot be corrected from your account, contact FMCSA for the next step.</Text>
      </View>
      </>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </View><PublicFooter /></ScrollView>
  </>;
}
const styles = StyleSheet.create({ page: { backgroundColor: "#F8F7F2" }, main: { width: "100%", maxWidth: 850, alignSelf: "center", padding: 24, gap: 20 },
  eyebrow: { color: "#27500A", fontWeight: "800", letterSpacing: 1 }, title: { fontSize: 38, fontWeight: "800", color: "#1A1915" },
  heading: { fontSize: 24, fontWeight: "800", color: "#27500A" }, question: { fontSize: 18, fontWeight: "800", color: "#1A1915" },
  body: { fontSize: 17, lineHeight: 26, color: "#333" }, card: { backgroundColor: "white", borderWidth: 1, borderColor: "#DDDCD3", borderRadius: 16, padding: 22, gap: 12 },
  input: { borderWidth: 1, borderColor: "#BDBBB2", backgroundColor: "white", borderRadius: 9, padding: 13, fontSize: 16 },
  guarantee: { fontSize: 19, lineHeight: 28, color: "#27500A", fontWeight: "800" }, button: { backgroundColor: "#27500A", borderRadius: 10, padding: 16, alignItems: "center" },
  buttonText: { color: "white", fontSize: 17, fontWeight: "800" }, link: { fontSize: 17, fontWeight: "800", color: "#27500A" }, error: { color: "#A32020", fontSize: 16 } });
