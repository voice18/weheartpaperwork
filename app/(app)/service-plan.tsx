import { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { auth, functions, isStaging, servicePlansV2Enabled } from "../../lib/firebase";
import { SERVICE_RATES_CENTS } from "../../lib/servicePlans";

type Plan = "assisted" | "managed";
type Quote = { quoteId: string; status: string; plan: Plan; activeDrivers: number; dqFiles: number;
  scope: string; intake: { drivers: string[]; trucks: string[]; trailers: string[] };
  price: { monthlyCents: number; setupCents: number;
    dqFileCents: number; firstPaymentCents: number; band: string; customRate: boolean } | null };
type Billing = { status?: string; setupStatus?: string; monthlyAmountCents?: number;
  cancelAtPeriodEnd?: boolean; cancelAt?: { toDate?: () => Date }; firstPaymentRefunded?: boolean };
type State = { quote: Quote | null; billing: Billing | null; setupPaid: boolean; setupWorkStatus: string | null;
  setupRefunded?: boolean; existingDriverCount: number };
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export default function ServicePlanPage() {
  const router = useRouter();
  const params = useLocalSearchParams<{ plan?: string; checkout?: string; setup?: string; from?: string }>();
  const [plan, setPlan] = useState<Plan>(params.plan === "assisted" ? "assisted" : "managed");
  const [dqFiles, setDqFiles] = useState("0");
  const [driverNames, setDriverNames] = useState("");
  const [truckUnits, setTruckUnits] = useState("");
  const [trailerUnits, setTrailerUnits] = useState("");
  const [preferredEmail, setPreferredEmail] = useState(auth.currentUser?.email || "");
  const [preferredPhone, setPreferredPhone] = useState("");
  const [textPermission, setTextPermission] = useState<boolean | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState("");
  const [checkoutCheckComplete, setCheckoutCheckComplete] = useState(false);
  const [setupCheckComplete, setSetupCheckComplete] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    try {
      const result = await httpsCallable<Record<string, never>, State>(functions, "getServicePlanV2")({});
      setState(result.data);
      setError("");
      return result.data;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load your plan."); }
    finally { setLoading(false); }
  };
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshMessage("");
    const latest = await load();
    if (latest) {
      const current = latest.billing?.monthlyAmountCents;
      setRefreshMessage(current == null
        ? latest.setupPaid ? "Status checked. Your one-time account setup is paid; your app remains free."
          : "Status checked. No paid plan is active yet."
        : `Status checked. Your current paid-help rate is ${money(current)}/month.`);
    }
    setRefreshing(false);
  };
  useEffect(() => { if (servicePlansV2Enabled) void load(); else setLoading(false); }, []);
  useEffect(() => {
    if ((params.checkout === "success" &&
        ["active", "trialing", "past_due"].includes(state?.billing?.status || "")) ||
        (params.setup === "success" && state?.setupPaid))
      router.replace("/(app)/service-onboarding" as any);
  }, [params.checkout, params.setup, state?.billing?.status, state?.setupPaid]);
  useEffect(() => {
    if (params.checkout !== "success" ||
        ["active", "trialing", "past_due"].includes(state?.billing?.status || "")) return;
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const checkPayment = async () => {
      if (stopped) return;
      await load();
      attempts += 1;
      if (!stopped && attempts < 24) timer = setTimeout(() => void checkPayment(), 2500);
      else if (!stopped) setCheckoutCheckComplete(true);
    };
    timer = setTimeout(() => void checkPayment(), 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [params.checkout, state?.billing?.status]);
  useEffect(() => {
    if (params.setup !== "success" || state?.setupPaid) return;
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const checkSetup = async () => {
      if (stopped) return;
      await load();
      attempts += 1;
      if (!stopped && attempts < 24) timer = setTimeout(() => void checkSetup(), 2500);
      else if (!stopped) setSetupCheckComplete(true);
    };
    timer = setTimeout(() => void checkSetup(), 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [params.setup, state?.setupPaid]);
  const run = async (action: () => Promise<void>) => {
    if (working) return;
    setWorking(true); setError("");
    try { await action(); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); }
    finally { setWorking(false); }
  };
  const requestQuote = () => run(async () => {
    if (textPermission === null) throw new Error("Choose whether service-related texts are okay.");
    const latest = await load();
    if (!latest) throw new Error("Could not refresh your driver list. Try again before requesting a quote.");
    const count = latest.existingDriverCount + driverNames.split(/\r?\n/).filter(name => name.trim()).length;
    const files = Number(dqFiles);
    if (!Number.isSafeInteger(files) || files < 0 || files > count)
      throw new Error("DQ-file setup cannot exceed your listed driver count.");
    await httpsCallable(functions, "requestServicePlanV2")({ plan, expectedDrivers: count,
      dqFiles: files, driverNames, truckUnits, trailerUnits,
      preferredEmail, preferredPhone, textPermission });
  });
  const accept = () => run(async () => {
    if (!state?.quote) return;
    await httpsCallable(functions, "acceptServicePlanV2")({ quoteId: state.quote.quoteId });
  });
  const withdraw = () => run(async () => {
    if (!window.confirm("Change this unpaid quote? Any open checkout will close. Your free app remains available.")) return;
    await httpsCallable(functions, "withdrawServicePlanV2")({});
  });
  const checkout = () => run(async () => {
    const result = await httpsCallable<{ returnOrigin: string }, { url: string }>(
      functions, "createServicePlanCheckoutV2")({ returnOrigin: window.location.origin });
    if (!result.data.url.startsWith("https://checkout.stripe.com/") ||
        !result.data.url.includes(isStaging ? "cs_test_" : "cs_live_")) throw new Error("Checkout payment mode does not match this site.");
    window.location.assign(result.data.url);
  });
  const optionalSetup = () => run(async () => {
    const result = await httpsCallable<{ returnOrigin: string }, { url: string }>(
      functions, "createFreeSetupCheckoutV2")({ returnOrigin: window.location.origin });
    if (!result.data.url.startsWith("https://checkout.stripe.com/") ||
        !result.data.url.includes(isStaging ? "cs_test_" : "cs_live_")) throw new Error("Checkout payment mode does not match this site.");
    window.location.assign(result.data.url);
  });
  if (!servicePlansV2Enabled) return <View style={styles.page}><Text>These service choices are not available yet.</Text></View>;
  if (loading) return <View style={styles.page}><ActivityIndicator /></View>;
  const quote = state?.quote;
  const billing = state?.billing;
  const paid = billing && ["active", "trialing", "past_due"].includes(billing.status || "");
  const planName = quote?.plan === "assisted" ? "Assisted Tracking" : "Managed Support";
  const serviceStarted = billing?.setupStatus === "complete";
  const canReturnToChoice = !paid && params.checkout !== "success" && params.from === "choice";
  const canReturnToSettings = !paid && params.checkout !== "success" && params.from === "settings";
  const backTarget = canReturnToChoice ? "/(app)/service-choice" : canReturnToSettings ? "/(app)/settings" : "/(app)/dashboard";
  const backLabel = canReturnToChoice ? "‹ Plan choices" : canReturnToSettings ? "‹ Settings" : "‹ Dashboard";
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.card}>
      <Pressable onPress={() => router.replace(backTarget as any)}><Text style={styles.link}>{backLabel}</Text></Pressable>
      <Text style={styles.title}>{paid ? billing?.status === "past_due" ? "Payment needs attention"
        : serviceStarted ? `${planName} is active` : "Thank you — your setup is underway"
        : params.checkout === "success" ? checkoutCheckComplete ? "Payment needs a closer look" : "Confirming your payment"
          : params.setup === "success" ? state?.setupPaid ? "Account setup payment received" : setupCheckComplete ? "Setup payment needs a closer look" : "Confirming account setup payment"
          : params.setup === "offer" ? "Free app + one-time setup help"
          : "Choose your level of help"}</Text>
      {!paid && params.checkout !== "success" && params.setup !== "success" && params.setup !== "offer" && <Text style={styles.body}>Your app, records, and reminders stay free. Paid help is optional. You complete filings and inspections and pay any outside fees.</Text>}
      {paid ? <>
        <Text style={styles.heading}>{planName} · {money(billing?.monthlyAmountCents || 0)}/month</Text>
        <Pressable style={styles.button} onPress={() => router.push("/(app)/service-onboarding" as any)}><Text style={styles.buttonText}>Review my setup questions</Text></Pressable>
        {billing?.status === "past_due" ? <Text style={styles.body}>Your payment needs attention. Open Settings to review billing and your plan status.</Text>
          : serviceStarted ? <Text style={styles.body}>Your selected support is active. Your dashboard shows the records and deadlines we are tracking together.</Text>
          : <>
            <Text style={styles.body}>Payment is confirmed. Answer the setup questions so we can check your records and contact you about anything missing. We will confirm when {planName} begins. Your dashboard and reminders are available now.</Text>
            <Text style={styles.body}>Your setup includes {quote?.activeDrivers ?? 0} quoted {quote?.activeDrivers === 1 ? "driver" : "drivers"}, {quote?.intake?.trucks?.length ?? 0} new {quote?.intake?.trucks?.length === 1 ? "truck" : "trucks"}, and {quote?.intake?.trailers?.length ?? 0} new {quote?.intake?.trailers?.length === 1 ? "trailer" : "trailers"}. We will verify these against your dashboard before adding records.</Text>
            <Text style={styles.body}>{state?.setupRefunded ? "Your first payment was fully refunded. The one-time setup fee is no longer marked paid." : "Your one-time account setup is covered."} Your next plan payment is {money(billing?.monthlyAmountCents || 0)}/month; there is no separate app charge.</Text>
          </>}
        {billing?.cancelAtPeriodEnd && <Text style={styles.notice}>Paid help is scheduled to end on the date shown in Settings. Your free app and records continue.</Text>}
        {billing?.firstPaymentRefunded && <Text style={styles.notice}>{billing.cancelAtPeriodEnd
          ? "Your first payment was refunded. This plan remains active until its scheduled end date and will not renew."
          : "Your first payment was refunded. This plan remains active and may renew until you end it in Settings."}</Text>}
        <Text style={styles.body}>{billing?.cancelAtPeriodEnd
          ? `After this plan ends, return here to choose Assisted Tracking or Managed Support.${state?.setupRefunded ? " A new one-time setup fee may apply because the first payment was refunded." : " Your one-time account setup will not be charged again."}`
          : `To change between Assisted Tracking and Managed Support, first end your current paid plan in Settings. It stays active through your paid period. Then return here to choose the other plan.${state?.setupRefunded ? " A new one-time setup fee may apply because the first payment was refunded." : " Your one-time account setup will not be charged again."}`}</Text>
        <Pressable style={styles.button} onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.buttonText}>Go to my dashboard</Text></Pressable>
        <Pressable style={styles.secondary} onPress={() => router.push("/(app)/settings")}><Text style={styles.link}>View plan and billing in Settings</Text></Pressable>
        {Platform.OS === "web" && <Pressable style={styles.secondary}
          onPress={() => router.push("/(app)/dq-file-setup" as any)}><Text style={styles.link}>Order a DQ file for an existing driver · $99 once</Text></Pressable>}
      </> : params.checkout === "success" ? <>
        <Text style={styles.body}>{checkoutCheckComplete
          ? "We have not received payment confirmation yet. Do not start another checkout. Refresh your status, or contact aaron@weheartpaperwork.com if it remains unconfirmed. Your free dashboard is still available."
          : "Stripe has returned you to We Heart Paperwork. We are confirming the payment before we show your plan as active. You do not need to check out again."}</Text>
        {!checkoutCheckComplete && <Text style={styles.body}>This page will update automatically. If it takes longer than a minute, use Refresh status below.</Text>}
        {checkoutCheckComplete && <Pressable style={styles.secondary} onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.link}>Go to my free dashboard</Text></Pressable>}
      </> : params.setup === "success" ? <>
        <Text style={styles.body}>{state?.setupPaid
          ? `Your $99 one-time setup is paid. Answer the setup questions next. We will contact you${auth.currentUser?.email ? ` at ${auth.currentUser.email}` : ""} about missing records, verify the information, and enter the agreed starting dates. Your free dashboard and reminders are available now. No monthly charge was started.`
          : setupCheckComplete
            ? "We have not received setup payment confirmation yet. Do not start another checkout. Refresh your status, or contact aaron@weheartpaperwork.com if it remains unconfirmed."
            : "Stripe returned you to We Heart Paperwork. We are confirming your one-time setup payment. You do not need to check out again."}</Text>
        {state?.setupPaid && <Pressable style={styles.button} onPress={() => router.replace("/(app)/service-onboarding" as any)}><Text style={styles.buttonText}>Answer setup questions</Text></Pressable>}
        <Pressable style={styles.secondary} onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.link}>Go to my free dashboard</Text></Pressable>
      </> : params.setup === "offer" ? <>
        <Text style={styles.heading}>Your app stays free</Text>
        <Text style={styles.body}>For $99 once, we will contact you to collect and verify your starting company, driver, truck, and trailer information and help enter the agreed records. You will maintain the dates and records after setup. There is no monthly app or support charge. Outside records, exams, and filing fees are separate; we will explain any cost before you order it.</Text>
        {state?.setupPaid ? <Text style={styles.notice}>Your one-time setup is already paid or waived. We will not charge you again.</Text>
          : <>
            <Text style={styles.price}>$99 once · $0/month</Text>
            <Pressable style={styles.button} onPress={optionalSetup} disabled={working} accessibilityRole="button"><Text style={styles.buttonText}>{working ? "Opening secure checkout…" : "Continue to secure $99 checkout"}</Text></Pressable>
          </>}
        <Pressable style={styles.secondary} onPress={() => router.replace("/(app)/dashboard")}><Text style={styles.link}>Continue with the free app</Text></Pressable>
      </> : quote?.status === "needs_custom_price" ? <>
        <Text style={styles.heading}>Your written price is being prepared</Text>
        <Text style={styles.body}>You listed {quote.activeDrivers} active drivers. Accounts above ten drivers need a custom monthly quote. No payment or service has started. Refresh here after we contact you with the exact price.</Text>
        {Platform.OS === "web" && <Pressable style={styles.secondary} onPress={withdraw} disabled={working}><Text style={styles.link}>Edit this request</Text></Pressable>}
      </> : (quote?.status === "quoted" || quote?.status === "accepted") && quote.price ? <>
        {params.checkout === "cancel" && <Text style={styles.notice}>Checkout was canceled. No payment was taken. Your free app is unchanged. You can try again or change this quote.</Text>}
        <Text style={styles.heading}>Your written quote · {quote.plan === "assisted" ? "Assisted Tracking" : "Managed Support"}</Text>
        <Text style={styles.body}>{quote.scope}</Text>
        <Text style={styles.notice}>This price covers our service, not outside records or filing fees. MVRs, medical exams or verification, and other third-party services may cost extra. We will explain any outside cost before you order it. DQ-file preparation is included only if separately listed below.</Text>
        <Text style={styles.body}>Quoted active drivers: {quote.activeDrivers} · Tier: {quote.price.band}</Text>
        {quote.price.customRate && <Text style={styles.notice}>This is a custom monthly rate approved for your account. Roster changes need a new review; the custom rate will not change automatically.</Text>}
        <Text style={styles.body}>New drivers listed: {quote.intake.drivers.join(", ") || "none"}. Trucks: {quote.intake.trucks.join(", ") || "none"}. Trailers: {quote.intake.trailers.join(", ") || "none"}.</Text>
        <Text style={styles.body}>DQ files to prepare: {quote.dqFiles}</Text>
        <Text style={styles.price}>{money(quote.price.monthlyCents)}/month</Text>
        <Text style={styles.body}>One-time account setup: {money(quote.price.setupCents)}{quote.price.setupCents === 0 ? " · already paid or waived" : ""}</Text>
        {quote.price.dqFileCents > 0 && <Text style={styles.body}>DQ-file preparation: {money(quote.price.dqFileCents)}</Text>}
        <Text style={styles.body}>First payment: {money(quote.price.firstPaymentCents)}. Later payments: {money(quote.price.monthlyCents)}/month. No second app charge.</Text>
        {!quote.price.customRate && <Text style={styles.body}>Your active driver count sets the monthly tier. If you cross a tier later, the new tier rate applies to your next monthly bill; there is no midcycle charge. Trucks and trailers do not change the price.</Text>}
        {Platform.OS === "web" && (quote.status === "quoted"
          ? <Pressable style={styles.button} onPress={accept} disabled={working}><Text style={styles.buttonText}>Accept this quote</Text></Pressable>
          : <Pressable style={styles.button} onPress={checkout} disabled={working}><Text style={styles.buttonText}>{working ? "Opening secure checkout…" : "Continue to secure checkout"}</Text></Pressable>)}
        {Platform.OS === "web" && <Pressable style={styles.secondary} onPress={withdraw} disabled={working}><Text style={styles.link}>Change this unpaid quote</Text></Pressable>}
      </> : quote?.status === "paid_setup" ? <>
        <Text style={styles.heading}>Payment received · setup in progress</Text>
        <Text style={styles.body}>We will review your records and confirm when your selected help starts. Your free app remains available.</Text>
      </> : <>
        {quote?.status === "declined" && <Text style={styles.notice}>Your previous support request was closed without payment. Your free app is still available. Correct the details below to request a new quote, or email aaron@weheartpaperwork.com if you have questions.</Text>}
        <View style={styles.options}>
          <Pressable style={styles.option} onPress={() => setPlan("assisted")}><Text style={styles.heading}>{plan === "assisted" ? "✓ " : ""}Assisted Tracking</Text><Text style={styles.body}>From {money(SERVICE_RATES_CENTS.assisted["0-1"])}/month. We watch your dates and send instructions; you maintain records.</Text></Pressable>
          <Pressable style={styles.option} onPress={() => setPlan("managed")}><Text style={styles.heading}>{plan === "managed" ? "✓ " : ""}Managed Support</Text><Text style={styles.body}>From {money(SERVICE_RATES_CENTS.managed["0-1"])}/month. We also maintain verified tracking dates from information you provide.</Text></Pressable>
        </View>
        {Platform.OS === "web" && <>
          <Text style={styles.body}>Both plans include a one-time $99 account setup, charged only once per company. Outside records and filing fees may cost extra; we will explain them before you order. A written quote shows your exact tier before checkout.</Text>
          <Text style={styles.body}>Already on your dashboard: {state?.existingDriverCount || 0} active drivers. Each additional driver you list below is included in your quote. We will confirm their records with you during setup; listing them here does not add a record or charge you.</Text>
          <Text style={styles.label}>Additional drivers to set up · one name per line</Text><TextInput style={styles.input} value={driverNames} onChangeText={setDriverNames} multiline placeholder="Driver full names" />
          <Text style={styles.label}>Trucks to set up · one unit number per line</Text><TextInput style={styles.input} value={truckUnits} onChangeText={setTruckUnits} multiline placeholder="Truck unit numbers" />
          <Text style={styles.label}>Trailers to set up · one unit number per line</Text><TextInput style={styles.input} value={trailerUnits} onChangeText={setTrailerUnits} multiline placeholder="Trailer unit numbers" />
          <Text style={styles.label}>DQ files you want us to prepare separately · $99 each</Text><TextInput style={styles.input} value={dqFiles} onChangeText={setDqFiles} keyboardType="number-pad" />
          <Text style={styles.label}>Best email</Text><TextInput style={styles.input} value={preferredEmail} onChangeText={setPreferredEmail} autoCapitalize="none" keyboardType="email-address" />
          <Text style={styles.label}>Best phone</Text><TextInput style={styles.input} value={preferredPhone} onChangeText={setPreferredPhone} keyboardType="phone-pad" />
          <Text style={styles.label}>May we text this number about your service and deadlines?</Text>
          <View style={styles.options}><Pressable style={styles.secondary} onPress={() => setTextPermission(true)}><Text>{textPermission === true ? "✓ " : ""}Yes</Text></Pressable><Pressable style={styles.secondary} onPress={() => setTextPermission(false)}><Text>{textPermission === false ? "✓ " : ""}No, email or call</Text></Pressable></View>
          <Pressable style={styles.button} onPress={requestQuote} disabled={working}><Text style={styles.buttonText}>Show my written quote</Text></Pressable>
        </>}
      </>}
      {Platform.OS === "web" && !paid && params.setup !== "offer" && params.setup !== "success" && !state?.setupPaid && (!quote || ["ended", "withdrawn", "declined"].includes(quote.status)) &&
        <View style={styles.setup}><Text style={styles.heading}>Prefer to manage it yourself?</Text>
          <Text style={styles.body}>The app is free. If you want us to enter your starting information, optional account setup is $99 once. It does not start a monthly subscription.</Text>
          <Pressable style={styles.secondary} onPress={optionalSetup} disabled={working}><Text style={styles.link}>Buy optional $99 setup</Text></Pressable>
        </View>}
      {!paid && state?.setupPaid && <Text style={styles.notice}>Your one-time account setup is already paid or waived. You will not pay it again if you change plans.</Text>}
      {!paid && state?.setupWorkStatus === "awaiting_setup" && <Pressable style={styles.secondary} onPress={() => router.push("/(app)/service-onboarding" as any)}><Text style={styles.link}>Review one-time setup questions</Text></Pressable>}
      {!paid && state?.setupWorkStatus === "awaiting_setup" && <Text style={styles.notice}>Your optional account setup was paid. We will contact you to gather and enter your starting records.</Text>}
      {!paid && state?.setupWorkStatus === "complete" && <Text style={styles.notice}>Your optional account setup work is complete.</Text>}
      {!paid && params.setup === "cancel" && <Text style={styles.notice}>Setup checkout was canceled. Your free account is unchanged.</Text>}
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable style={styles.secondary} onPress={() => void refresh()} disabled={refreshing}>
        <Text style={styles.link}>{refreshing ? "Checking status…" : "Refresh status"}</Text>
      </Pressable>
      {!!refreshMessage && <Text style={styles.body}>{refreshMessage}</Text>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", padding: 20, backgroundColor: "#F8F7F2" },
  card: { width: "100%", maxWidth: 700, backgroundColor: "white", borderWidth: 1,
    borderColor: "#DDDCD3", borderRadius: 18, padding: 24, gap: 14 },
  title: { fontSize: 30, fontWeight: "800", color: "#1A1915" },
  heading: { fontSize: 19, fontWeight: "800", color: "#27500A" },
  body: { fontSize: 16, lineHeight: 23, color: "#55554F" },
  label: { fontSize: 15, fontWeight: "700", color: "#242420" },
  price: { fontSize: 26, fontWeight: "800", color: "#27500A" },
  link: { fontSize: 16, fontWeight: "700", color: "#27500A" },
  button: { backgroundColor: "#27500A", padding: 15, borderRadius: 12, alignItems: "center" },
  buttonText: { color: "white", fontSize: 16, fontWeight: "800" },
  secondary: { borderWidth: 1, borderColor: "#A6BB92", padding: 12, borderRadius: 10, alignItems: "center" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  option: { flexGrow: 1, minWidth: 220, borderWidth: 1, borderColor: "#A6BB92", borderRadius: 12, padding: 15, gap: 5 },
  input: { borderWidth: 1, borderColor: "#CCC", borderRadius: 9, padding: 12, fontSize: 16 },
  setup: { marginTop: 10, borderTopWidth: 1, borderColor: "#DDD", paddingTop: 18, gap: 10 },
  notice: { backgroundColor: "#EAF3DC", color: "#27500A", padding: 12, borderRadius: 9 },
  error: { color: "#A32D2D", fontSize: 15 },
});
