
import { useEffect, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Share,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  Modal,
  TextInput,
  TouchableOpacity,
} from "react-native";
import { router } from "expo-router";
import * as Notifications from "expo-notifications";
import IPhoneAppCard from "../../../components/IPhoneAppCard";
import {
  getIdTokenResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signOut,
  verifyBeforeUpdateEmail,
} from "firebase/auth";
import {
  arrayUnion,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  collection,
  onSnapshot,
} from "firebase/firestore";
import { auth, db, functions, isStaging, servicePlansV2Enabled } from "../../../lib/firebase";
import { registerForPushNotifications } from "../../../lib/registerPushNotifications";
import SettingsRow from "../../../components/settings/SettingsRow";
import { useComplianceStore } from "../../../store/useComplianceStore";
import Constants from "expo-constants";
import type {
  CarrierBilling,
} from "../../../lib/billing";
import * as Linking from "expo-linking";
import { httpsCallable } from "firebase/functions";
import { useManagedSupportAvailability } from "../../../lib/useManagedSupportAvailability";

export default function SettingsScreen() {
  const managedAvailable = useManagedSupportAvailability();
    const appVersion =
  Constants.expoConfig?.version ?? "1.0.0";
  const [notificationsEnabled, setNotificationsEnabled] =
    useState(true);

  const [billing, setBilling] =
  useState<CarrierBilling | null>(null);

  const [billingLoaded, setBillingLoaded] =
  useState(false);
  const [managedBilling, setManagedBilling] = useState<{
    status?: string; stripeSubscriptionId?: string; monthlyAmountCents?: number; cancelAtPeriodEnd?: boolean; cancelAt?: { toDate?: () => Date };
    servicePlanVersion?: number; plan?: "assisted" | "managed"; setupStatus?: string;
    firstPaymentRefunded?: boolean;
  } | null>(null);
  const [managedQuotedMonthly, setManagedQuotedMonthly] = useState<number | null>(null);
  const [managedRequestStatus, setManagedRequestStatus] = useState<string | null>(null);
  const [isOwnerAdmin, setIsOwnerAdmin] = useState(false);
  const [endingManaged, setEndingManaged] = useState(false);
  const [endingAll, setEndingAll] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, user => {
      setIsOwnerAdmin(false);
      if (!user) return;
      void getIdTokenResult(user, true).then(token => {
        if (active && auth.currentUser?.uid === user.uid)
          setIsOwnerAdmin(token.claims.ownerAdmin === true);
      }).catch(() => { if (active) setIsOwnerAdmin(false); });
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  const [activeDriverCount, setActiveDriverCount] =
  useState(0);

  const [deletingAccount, setDeletingAccount] =
  useState(false);

  const [referralCode, setReferralCode] =
  useState("");
  const [referralError, setReferralError] = useState("");

  const [loadingReferralCode, setLoadingReferralCode] =
    useState(false);
  const [rewardSummary, setRewardSummary] = useState<string>("View balances");
  const [rewardDetailsOpen, setRewardDetailsOpen] = useState(false);
  const [loadingRewardDetails, setLoadingRewardDetails] = useState(false);
  const [rewardDetails, setRewardDetails] = useState<{
    accountingActive: boolean;
    payoutsActive: boolean;
    directReferralCount: number;
    pendingCents: number;
    heldCents: number;
    availableCents: number;
    reservedCents: number;
    paidCents: number;
  } | null>(null);
  const loadRewardSummary = async () => {
    setRewardDetailsOpen(true);
    setLoadingRewardDetails(true);
    try {
      const result = await httpsCallable<Record<string, never>, {
        accountingActive: boolean; payoutsActive: boolean;
        summary: { directReferralCount: number; pendingCents: number; heldCents: number; availableCents: number; reservedCents: number; paidCents: number };
      }>(functions, "getReferralDashboard")({});
      const data = result.data;
      setRewardDetails({
        accountingActive: data.accountingActive,
        payoutsActive: data.payoutsActive,
        directReferralCount: data.summary.directReferralCount,
        pendingCents: data.summary.pendingCents,
        heldCents: data.summary.heldCents,
        availableCents: data.summary.availableCents,
        reservedCents: data.summary.reservedCents,
        paidCents: data.summary.paidCents,
      });
      if (!data.accountingActive) { setRewardSummary("Accounting activation pending"); return; }
      const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
      setRewardSummary(`${money(data.summary.availableCents)} available`);
    } catch {
      setRewardDetails(null);
      setRewardSummary("Unable to load — tap to retry");
    } finally {
      setLoadingRewardDetails(false);
    }
  };

  useEffect(() => {
  const userId = auth.currentUser?.uid;

  if (!userId) {
    setBilling(null);
    setBillingLoaded(true);
    setActiveDriverCount(0);
    return;
  }

  const carrierRef = doc(
    db,
    "carriers",
    userId
  );

  const driversRef = collection(
  db,
  "carriers",
  userId,
  "drivers"
);

  const unsubscribeCarrier = onSnapshot(
    carrierRef,
    (snapshot) => {
      const carrierData = snapshot.data();

      setBilling(
        (carrierData?.billing as CarrierBilling) ??
          null
      );

      setBillingLoaded(true);
    },
    (error) => {
      console.error(
        "Unable to load billing information:",
        error
      );

      setBilling(null);
      setBillingLoaded(true);
    }
  );

  const unsubscribeManagedBilling = onSnapshot(doc(db, "managedServiceBilling", userId),
    snapshot => setManagedBilling(snapshot.exists() ? snapshot.data() : null),
    error => console.error("Unable to load managed billing:", error));
  const unsubscribeManagedRequest = onSnapshot(doc(db, "managedServiceRequests", userId),
    snapshot => setManagedRequestStatus(snapshot.exists() ? String(snapshot.data()?.status || "") : null),
    error => console.error("Unable to load managed request status:", error));
  void httpsCallable<Record<string, never>, { quote: { price?: { firstYearMonthly?: number } } | null }>(
    functions, "getManagedServiceQuote")({}).then(result => {
      const value = result.data.quote?.price?.firstYearMonthly;
      setManagedQuotedMonthly(typeof value === "number" ? value : null);
    }).catch(() => setManagedQuotedMonthly(null));

  const unsubscribeDrivers = onSnapshot(
     driversRef,
    (snapshot) => {
          const activeCount = snapshot.docs.filter(
      (driverDoc) =>
        driverDoc.data().status !== "inactive"
    ).length;

    setActiveDriverCount(activeCount);
    },
    (error) => {
      console.error(
        "Unable to count active drivers:",
        error
      );

      setActiveDriverCount(0);
    }
  );

  return () => {
    unsubscribeManagedBilling();
    unsubscribeManagedRequest();
    unsubscribeCarrier();
    unsubscribeDrivers();
  };
}, []);


const [openingBillingPortal, setOpeningBillingPortal] =
  useState(false);

const [companyName, setCompanyName] = useState("");
const setUsdotInStore = useComplianceStore((state) => state.setUsdot);

const [usdotModalOpen, setUsdotModalOpen] = useState(false);
const [usdotDraft, setUsdotDraft] = useState("");
const [usdotError, setUsdotError] = useState("");
const [savingUsdot, setSavingUsdot] = useState(false);

const [usdotNumber, setUsdotNumber] = useState("");
const [phoneNumber, setPhoneNumber] = useState("");

const [loadingCompany, setLoadingCompany] = useState(true);

const [phoneModalOpen, setPhoneModalOpen] = useState(false);
const [phoneDraft, setPhoneDraft] = useState("");
const [savingPhone, setSavingPhone] = useState(false);

const [emailModalOpen, setEmailModalOpen] = useState(false);
const [emailDraft, setEmailDraft] = useState("");
const [savingEmail, setSavingEmail] = useState(false);

const [savingNotifications, setSavingNotifications] = useState(false);

const [companyNameModalOpen, setCompanyNameModalOpen] =
  useState(false);

const [companyNameDraft, setCompanyNameDraft] =
  useState("");

const [savingCompanyName, setSavingCompanyName] =
  useState(false);

useEffect(() => {
  const loadCompanySettings = async () => {
    const user = auth.currentUser;

    if (!user) {
      setLoadingCompany(false);
      return;
    }

    try {
      const carrierSnap = await getDoc(
        doc(db, "carriers", user.uid)
      );

      if (carrierSnap.exists()) {
        const data = carrierSnap.data();

        setCompanyName(
          typeof data.companyName === "string"
            ? data.companyName
            : ""
        );

        setUsdotNumber(
          typeof data.usdotNumber === "string"
            ? data.usdotNumber
            : ""
        );

        setPhoneNumber(
          typeof data.phoneNumber === "string"
            ? data.phoneNumber
            : ""
        );


      }

            const userSnap = await getDoc(
              doc(db, "users", user.uid)
            );

            if (userSnap.exists()) {
              const userData = userSnap.data();

              const accountNotificationsEnabled =
                userData.notificationsEnabled === true;

              if (
                Platform.OS === "web" ||
                !accountNotificationsEnabled
              ) {
                setNotificationsEnabled(
                  accountNotificationsEnabled
                );
              } else {
                try {
                  const permissions =
                    await Notifications.getPermissionsAsync();

                  if (permissions.status !== "granted") {
                    setNotificationsEnabled(false);
                  } else {
                    const projectId =
                      Constants.expoConfig?.extra?.eas?.projectId ??
                      Constants.easConfig?.projectId;

                    if (!projectId) {
                      setNotificationsEnabled(false);
                    } else {
                      const tokenResponse =
                        await Notifications.getExpoPushTokenAsync({
                          projectId,
                        });

                      const storedToken =
                        typeof userData.expoPushToken === "string"
                          ? userData.expoPushToken
                          : "";

                      setNotificationsEnabled(
                        tokenResponse.data === storedToken
                      );
                    }
                  }
                } catch (notificationError) {
                  console.log(
                    "Unable to verify notification device:",
                    notificationError
                  );

                  setNotificationsEnabled(false);
                }
              }
            }

    } catch (error) {
      console.log("Unable to load company settings:", error);

      Alert.alert(
        "Unable to load company information",
        "Please try again."
      );
    } finally {
      setLoadingCompany(false);
    }
  };

  loadCompanySettings();
}, []);



const openCompanyNameEditor = () => {
  setCompanyNameDraft(companyName);
  setCompanyNameModalOpen(true);
};

const saveCompanyName = async () => {
  const user = auth.currentUser;
  const cleanedName = companyNameDraft.trim();

  if (!user) {
    Alert.alert("Not signed in", "Please log in again.");
    return;
  }

  if (!cleanedName) {
    Alert.alert(
      "Company name required",
      "Enter your company name before saving."
    );
    return;
  }

  try {
    setSavingCompanyName(true);

    await setDoc(
      doc(db, "carriers", user.uid),
      {
        companyName: cleanedName,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    setCompanyName(cleanedName);
    setCompanyNameModalOpen(false);
  } catch (error) {
    console.log("Company name save failed:", error);

    Alert.alert(
      "Unable to save",
      "Your company name could not be updated."
    );
  } finally {
    setSavingCompanyName(false);
  }
};


const openUsdotEditor = () => {
  setUsdotDraft(usdotNumber);
  setUsdotError("");
  setUsdotModalOpen(true);
};

const saveUsdotNumber = async () => {
  const user = auth.currentUser;
  const cleanedNumber = usdotDraft.replace(/\D/g, "");

  if (!user) {
    setUsdotError("Sign in again before saving your USDOT number.");
    return;
  }

  if (!cleanedNumber) {
    setUsdotError("Enter your USDOT number before saving.");
    return;
  }

  try {
    setSavingUsdot(true);


    await setUsdotInStore(cleanedNumber);

    setUsdotNumber(cleanedNumber);
    setUsdotError("");
    setReferralError("");
    setUsdotModalOpen(false);
  } catch (error) {
    console.log("USDOT save failed:", error);
    setUsdotError(error instanceof Error ? error.message : "Your USDOT number could not be updated.");
  } finally {
    setSavingUsdot(false);
  }
};

const openPhoneEditor = () => {
  setPhoneDraft(phoneNumber);
  setPhoneModalOpen(true);
};

const savePhoneNumber = async () => {
  const user = auth.currentUser;
  const cleanedPhone = phoneDraft.trim();

  if (!user) {
    Alert.alert("Not signed in", "Please log in again.");
    return;
  }

  if (!cleanedPhone) {
    Alert.alert(
      "Phone number required",
      "Enter a company phone number before saving."
    );
    return;
  }

  try {
    setSavingPhone(true);

    await setDoc(
      doc(db, "carriers", user.uid),
      {
        phoneNumber: cleanedPhone,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    setPhoneNumber(cleanedPhone);
    setPhoneModalOpen(false);
  } catch (error) {
    console.log("Phone number save failed:", error);

    Alert.alert(
      "Unable to save",
      "Your phone number could not be updated."
    );
  } finally {
    setSavingPhone(false);
  }
};

const openEmailEditor = () => {
  setEmailDraft(auth.currentUser?.email ?? "");
  setEmailModalOpen(true);
};

const saveLoginEmail = async () => {
  const user = auth.currentUser;
  const cleanedEmail = emailDraft.trim().toLowerCase();

  if (!user) {
    Alert.alert("Not signed in", "Please log in again.");
    return;
  }

  if (!cleanedEmail || !cleanedEmail.includes("@")) {
    Alert.alert(
      "Valid email required",
      "Enter a valid email address before saving."
    );
    return;
  }

  if (cleanedEmail === user.email?.toLowerCase()) {
    setEmailModalOpen(false);
    return;
  }

  try {
    setSavingEmail(true);

    await verifyBeforeUpdateEmail(user, cleanedEmail);

    setEmailModalOpen(false);

    Alert.alert(
      "Verification email sent",
      `Open the message sent to ${cleanedEmail} and verify the address. Your login email will change after verification.`
    );
  } catch (error: any) {
    console.log("Email update failed:", error);

    if (error?.code === "auth/requires-recent-login") {
      Alert.alert(
        "Please sign in again",
        "For security, log out and sign back in before changing your email."
      );
      return;
    }

    if (error?.code === "auth/email-already-in-use") {
      Alert.alert(
        "Email already in use",
        "That email address belongs to another account."
      );
      return;
    }

    if (error?.code === "auth/invalid-email") {
      Alert.alert(
        "Invalid email",
        "Enter a valid email address."
      );
      return;
    }

    Alert.alert(
      "Unable to change email",
      "Please check the address and try again."
    );
  } finally {
    setSavingEmail(false);
  }
};

const updateNotificationStatus = async (
  enabled: boolean
) => {
  const user = auth.currentUser;

  if (!user || savingNotifications) {
    return;
  }

  const previousValue = notificationsEnabled;

  try {
    setSavingNotifications(true);

    // Turning notifications off does not remove the token.
    // Keeping it allows the user to turn notifications back on easily.
    if (!enabled) {
      await setDoc(
        doc(db, "users", user.uid),
        {
          notificationsEnabled: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setNotificationsEnabled(false);
      return;
    }

    // Turning notifications on must register this specific device.
    const registration =
      await registerForPushNotifications();

    if (!registration.success) {
      setNotificationsEnabled(false);

      Alert.alert(
        registration.reason === "web"
          ? "Use the mobile app"
          : "Notifications not enabled",
        registration.message
      );

      return;
    }

    await setDoc(
      doc(db, "users", user.uid),
      {
        notificationsEnabled: true,
        expoPushToken: registration.expoPushToken,
        expoPushTokens: arrayUnion(registration.expoPushToken),
        notificationTokenUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    // Keep the carrier copy synchronized for now because onboarding
    // currently writes notification fields there too.
    await setDoc(
      doc(db, "carriers", user.uid),
      {
        notificationsEnabled: true,
        expoPushToken: registration.expoPushToken,
        notificationTokenUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    setNotificationsEnabled(true);

    Alert.alert(
      "Notifications enabled",
      "This device is now registered to receive paperwork reminders."
    );
  } catch (error) {
    console.log(
      "Notification registration failed:",
      error
    );

    setNotificationsEnabled(previousValue);

    Alert.alert(
      "Unable to enable notifications",
      "Please check your connection and try again."
    );
  } finally {
    setSavingNotifications(false);
  }
};


const handleChangePassword = () => {
  const email = auth.currentUser?.email;

  if (!email) {
    if (Platform.OS === "web") {
      window.alert(
        "We could not find an email address for this account."
      );
    } else {
      Alert.alert(
        "Email unavailable",
        "We could not find an email address for this account."
      );
    }

    return;
  }

  const sendResetEmail = async () => {
    try {
      await sendPasswordResetEmail(
        auth,
        email
      );

      if (Platform.OS === "web") {
        window.alert(
          `Password reset email sent to ${email}.`
        );
      } else {
        Alert.alert(
          "Email sent",
          "Check your inbox for a link to change your password."
        );
      }
    } catch (error) {
      console.log(
        "Password reset failed:",
        error
      );

      if (Platform.OS === "web") {
        window.alert(
          "Unable to send the password reset email. Please try again."
        );
      } else {
        Alert.alert(
          "Unable to send email",
          "Please check your connection and try again."
        );
      }
    }
  };

  if (Platform.OS === "web") {
    void sendResetEmail();
    return;
  }

  Alert.alert(
    "Change password",
    `We will send a password-reset link to ${email}.`,
    [
      {
        text: "Cancel",
        style: "cancel",
      },
      {
        text: "Send email",
        onPress: sendResetEmail,
      },
    ]
  );
};


  const handleLogOut = async () => {
    try {
      await signOut(auth);
      router.replace("/(auth)/login");
    } catch (error) {
      console.log("Logout error:", error);

      Alert.alert(
        "Unable to log out",
        "Please try again."
      );
    }
  };

  async function handleManageBilling() {
  if (openingBillingPortal) {
    return;
  }

  try {
    setOpeningBillingPortal(true);

    const createBillingPortalSession = httpsCallable<
      Record<string, never>,
      { url: string }
    >(
      functions,
      "createBillingPortalSession"
    );

    const result =
      await createBillingPortalSession({});

    const portalUrl = result.data?.url;

    if (!portalUrl) {
      throw new Error(
        "Stripe did not return a billing portal URL."
      );
    }

    await Linking.openURL(portalUrl);
  } catch (error: any) {
    console.error(
      "Unable to open billing portal:",
      error
    );

    const message =
      typeof error?.details === "string"
        ? error.details
        : typeof error?.message === "string"
          ? error.message
          : "Billing is not available right now.";

    Alert.alert(
      "Unable to open billing",
      message
    );
  } finally {
    setOpeningBillingPortal(false);
  }
}

  async function handlePaidHelpBilling() {
    if (openingBillingPortal) return;
    setOpeningBillingPortal(true);
    try {
      const result = await httpsCallable<{ returnOrigin?: string }, { url: string }>(
        functions, "createServicePlanPortalV2")({
          ...(Platform.OS === "web" ? { returnOrigin: window.location.origin } : {}),
        });
      const url = new URL(result.data.url);
      if (url.protocol !== "https:" ||
          !(url.hostname === "billing.stripe.com" || url.hostname.endsWith(".billing.stripe.com")))
        throw new Error("Stripe did not return a secure billing page.");
      await Linking.openURL(url.toString());
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      if (Platform.OS === "web") window.alert(`Could not open billing: ${message}`);
      else Alert.alert("Could not open billing", message);
    } finally { setOpeningBillingPortal(false); }
  }

  async function endManagedSupport() {
    if (endingManaged || managedBilling?.cancelAtPeriodEnd) return;
    const title = "End managed support?";
    const detail = `Only hands-on managed support and its charge will end at the close of the current paid period. Your ${billing?.status === "trialing" ? "app trial" : "app subscription"}, dashboard, records, and reminders will continue.`;
    const confirmed = Platform.OS === "web"
      ? window.confirm(`${title}\n\n${detail}`)
      : await new Promise<boolean>(resolve => Alert.alert(title, detail, [
          { text: "Keep managed support", style: "cancel", onPress: () => resolve(false) },
          { text: "End managed support", style: "destructive", onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) }));
    if (!confirmed) return;
    setEndingManaged(true);
    try {
      const result = await httpsCallable<Record<string, never>, { cancelAtMillis: number }>(
        functions, "endMyManagedSupport")({});
      const date = new Date(result.data.cancelAtMillis).toLocaleDateString();
      const accessLabel = billing?.status === "trialing" ? "app trial" : "app subscription";
      if (Platform.OS === "web") window.alert(`Managed support ends ${date}. Your ${accessLabel}, records, and reminders continue.`);
      else Alert.alert("Managed support ending", `Managed support ends ${date}. Your ${accessLabel}, records, and reminders continue.`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Please try again.";
      if (Platform.OS === "web") window.alert(`Could not end managed support: ${detail}`);
      else Alert.alert("Could not end managed support", detail);
    } finally { setEndingManaged(false); }
  }

  async function endPaidHelpV2() {
    if (endingManaged || managedBilling?.cancelAtPeriodEnd) return;
    const detail = "Assisted Tracking or Managed Support and its monthly charge will end at the close of your current paid period. Your free dashboard, records, and reminders will continue.";
    const confirmed = Platform.OS === "web"
      ? window.confirm(`End paid help?\n\n${detail}`)
      : await new Promise<boolean>(resolve => Alert.alert("End paid help?", detail, [
          { text: "Keep paid help", style: "cancel", onPress: () => resolve(false) },
          { text: "End paid help", style: "destructive", onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) }));
    if (!confirmed) return;
    setEndingManaged(true);
    try {
      await httpsCallable(functions, "endServicePlanV2")({});
      const message = "Paid help is scheduled to end at the close of your current paid period. Your free app and records continue.";
      if (Platform.OS === "web") window.alert(message);
      else Alert.alert("Paid help ending", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      if (Platform.OS === "web") window.alert(`Could not end paid help: ${message}`);
      else Alert.alert("Could not end paid help", message);
    } finally { setEndingManaged(false); }
  }

  async function endAllServices() {
    if (endingAll || billing?.cancelAtPeriodEnd || billing?.cancelAt) return;
    const detail = "Both managed support and the app subscription will end at the close of their current paid periods. You will lose dashboard access when the app subscription ends. Your account and records are not deleted.";
    const confirmed = Platform.OS === "web"
      ? window.confirm(`End all services?\n\n${detail}`)
      : await new Promise<boolean>(resolve => Alert.alert("End all services?", detail, [
          { text: "Keep services", style: "cancel", onPress: () => resolve(false) },
          { text: "End all services", style: "destructive", onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) }));
    if (!confirmed) return;
    setEndingAll(true);
    try {
      const result = await httpsCallable<Record<string, never>, { cancelAtMillis: number }>(
        functions, "endMyAllServices")({});
      const detail = `App subscription ends ${new Date(result.data.cancelAtMillis).toLocaleDateString()}. Managed support also ends at its paid period. Your account and records remain until you delete them.`;
      if (Platform.OS === "web") window.alert(detail);
      else Alert.alert("All services ending", detail);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Please try again.";
      if (Platform.OS === "web") window.alert(`Could not end all services: ${detail}`);
      else Alert.alert("Could not end all services", detail);
    } finally { setEndingAll(false); }
  }

const loadReferralCode =
  async (): Promise<string | null> => {
    if (loadingReferralCode) {
      return null;
    }

    if (!/^\d{1,8}$/.test(usdotNumber.trim())) {
      setReferralError("Add and save your USDOT number in Company settings above, then get your referral code.");
      return null;
    }

    try {
      setLoadingReferralCode(true);
      setReferralError("");

      const getReferralCode = httpsCallable<
        { acceptTerms: boolean },
        { code: string }
      >(
        functions,
        "getReferralCode"
      );

      const result = await getReferralCode({ acceptTerms: true });

      if (
        !result.data?.code ||
        typeof result.data.code !== "string"
      ) {
        throw new Error(
          "Referral code was not returned."
        );
      }

      setReferralCode(result.data.code);
      setReferralError("");

      return result.data.code;
    } catch (error: any) {
      console.error(
        "Unable to load referral code:",
        error
      );

      const detail = typeof error?.message === "string" ? error.message : "Please try again.";
      setReferralError(detail);
      if (Platform.OS !== "web") Alert.alert("Unable to load referral code", detail);

      return null;
    } finally {
      setLoadingReferralCode(false);
    }
  };
  const handleShareReferralLink = async () => {
  const code = await loadReferralCode();
  if (!code) return;

  const referralBaseUrl =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.origin
      : isStaging
        ? "https://weheartpaperwork-staging.web.app"
        : "https://weheartpaperwork.com";
  const referralLink =
    `${referralBaseUrl}/join?ref=${code}`;

  try {
    if (Platform.OS === "web") {
      try {
        await navigator.clipboard.writeText(
          referralLink
        );

        if (typeof window !== "undefined") {
          window.alert(
            "Referral link copied."
          );
        }
      } catch {
        if (typeof window !== "undefined") {
          window.prompt(
            "Copy your referral link:",
            referralLink
          );
        }
      }

      return;
    }

    await Share.share({
      message:
        `I use We Heart Paperwork to help manage my company's trucking compliance. ` +
        `If you operate a motor-carrier company, you can learn more and create your company account here: ${referralLink} ` +
        `I may receive a referral reward if your company signs up through my link.`,
      ...(Platform.OS === "ios" ? { url: referralLink } : {}),
    });
  } catch (error) {
    console.error(
      "Unable to share referral link:",
      error
    );

    Alert.alert(
      "Unable to share referral link",
      "Please try again."
    );
  }
};
const estimatedMonthlyAmountCents =
  billing?.status === "free" ? 0 : 200 + activeDriverCount * 100;

const estimatedMonthlyAmount =
  `$${(
    estimatedMonthlyAmountCents / 100
  ).toFixed(2)}`;

const billingStatus =
  billing?.status ?? null;
const appEndScheduled = Boolean(billing?.cancelAtPeriodEnd || billing?.cancelAt);

const billingStatusLabel = (() => {
  if (appEndScheduled && ["active", "trialing", "past_due"].includes(billingStatus || ""))
    return "Ending at period end";
  switch (billingStatus) {
    case "free":
      return "Free · active";
    case "trialing":
      return "Free trial";
    case "active":
      return "Active";
    case "past_due":
      return "Payment past due";
    case "canceled":
      return "Canceled";
    case "unpaid":
      return "Unpaid";
    default:
      return billingLoaded
        ? "Setup required"
        : "Loading…";
  }
})();

const billingStatusColor = (() => {
  if (appEndScheduled) return "#854F0B";
  switch (billingStatus) {
    case "free":
    case "trialing":
    case "active":
      return "#587A3B";
    case "past_due":
      return "#854F0B";
    case "canceled":
    case "unpaid":
      return "#A33A32";
    default:
      return "#68707C";
  }
})();

const v2PaidHelp = billingStatus === "free" && managedBilling?.servicePlanVersion === 2 &&
  ["active", "trialing", "past_due"].includes(managedBilling.status || "");

const performDeleteAccount = async () => {
  if (deletingAccount) {
    return;
  }

  setDeletingAccount(true);

  try {
    const deleteAccount = httpsCallable<
      Record<string, never>,
      { success: boolean }
    >(
      functions,
      "deleteAccount"
    );

    await deleteAccount({});

    try {
      await signOut(auth);
    } catch {
      // The backend may already have deleted the
      // Firebase Auth user. Either way, return to login.
    }

    router.replace("/(auth)/login");
  } catch (error: any) {
    console.error(
      "Account deletion failed:",
      error
    );

    const message =
      typeof error?.details === "string"
        ? error.details
        : "Your account could not be deleted. Please try again.";

    Alert.alert(
      "Unable to delete account",
      message
    );
  } finally {
    setDeletingAccount(false);
  }
};

const handleDeleteAccount = () => {
  if (deletingAccount) {
    return;
  }

  if (
    Platform.OS === "web" &&
    typeof window !== "undefined"
  ) {
    const firstConfirmed = window.confirm(
      "Delete account?\n\n" +
      "This permanently deletes your company account, drivers, compliance records, and history. " +
      "Your subscription will also be canceled. This cannot be undone."
    );

    if (!firstConfirmed) {
      return;
    }

    const finalConfirmed = window.confirm(
      "Delete permanently?\n\n" +
      "This is your final confirmation. Your account and company data cannot be recovered after deletion."
    );

    if (!finalConfirmed) {
      return;
    }

    void performDeleteAccount();
    return;
  }

  Alert.alert(
    "Delete account?",
    "This permanently deletes your company account, drivers, compliance records, and history. Your subscription will also be canceled. This cannot be undone.",
    [
      {
        text: "Cancel",
        style: "cancel",
      },
      {
        text: "Continue",
        style: "destructive",
        onPress: () => {
          Alert.alert(
            "Delete permanently?",
            "This is your final confirmation. Your account and company data cannot be recovered after deletion.",
            [
              {
                text: "Cancel",
                style: "cancel",
              },
              {
                text: "Delete permanently",
                style: "destructive",
                onPress: performDeleteAccount,
              },
            ]
          );
        },
      },
    ]
  );
};

const cancellationDateLabel = (() => {
  const cancelAt = billing?.cancelAt;

  if (!cancelAt) {
    return null;
  }

  try {
    return cancelAt
      .toDate()
      .toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
  } catch (error) {
    console.error(
      "Unable to format cancellation date:",
      error
    );

    return null;
  }
})();
const trialEndLabel = (() => {
  const trialEndsAt = billing?.trialEndsAt;

  if (!trialEndsAt) {
    return null;
  }

  try {
    return trialEndsAt
      .toDate()
      .toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
  } catch (error) {
    console.error(
      "Unable to format trial end date:",
      error
    );

    return null;
  }
})();

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
      >
        {Platform.OS === "web" && (
        <TouchableOpacity
          onPress={() => window.location.assign("/dashboard")}
          style={{
            alignSelf: "flex-start",
            paddingVertical: 6,
            marginBottom: 10,
          }}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: "700",
              color: "#27500A",
            }}
          >
            ‹ Dashboard
          </Text>
        </TouchableOpacity>
      )}
        <View style={styles.header}>
          <Text style={styles.title}>Settings</Text>
          <Text style={styles.subtitle}>
            Manage your company, account, notifications, and subscription.
          </Text>
        </View>

        {isOwnerAdmin && <>
          <Text style={styles.sectionLabel}>Owner tools</Text>
          <View style={styles.card}>
            {servicePlansV2Enabled && <SettingsRow label="Assisted and Managed requests"
              value="New quotes, payment, and setup"
              onPress={() => router.push("/(app)/owner-service-plans" as any)} />}
            <SettingsRow label={servicePlansV2Enabled ? "Service work queue" : "Managed tracking workspace"}
              value={servicePlansV2Enabled ? "Assisted and Managed deadline work" : "Customer requests, quotes, and managed work"}
              onPress={() => router.push("/(app)/owner-managed" as any)} />
            <SettingsRow label="Review inbox"
              onPress={() => router.push("/(app)/owner-reviews" as any)} />
            <SettingsRow label="UCR filing requests"
              value="Review, quote, and complete one-time UCR filings"
              onPress={() => router.push("/(app)/owner-ucr" as any)} />
          </View>
        </>}

        <Text style={styles.sectionLabel}>
          Company
        </Text>

        <View style={styles.card}>
                <SettingsRow
            label="Company name"
            value={
                loadingCompany
                ? "Loading..."
                : companyName || "Not entered"
            }
            onPress={openCompanyNameEditor}
            />

          <SettingsRow
            label="USDOT number"
                  value={
            loadingCompany
            ? "Loading..."
             : usdotNumber || "Not entered"
            }
            onPress={openUsdotEditor}
          />

                    <SettingsRow
            label="Phone number"
            value={
                loadingCompany
                ? "Loading..."
                : phoneNumber || "Not entered"
            }
            showDivider={false}
            onPress={openPhoneEditor}
            />
        </View>

        <Text style={styles.sectionLabel}>
          Account
        </Text>

        <View style={styles.card}>
          <SettingsRow
        label="Login email"
        value={auth.currentUser?.email ?? "Not available"}
        onPress={openEmailEditor}
      />

                <SettingsRow
            label="Change password"
            onPress={handleChangePassword}
            />

          <SettingsRow
            label="Log out"
            valueColor="#A32D2D"
            showDivider={false}
            onPress={handleLogOut}
          />
        </View>

        <Text style={styles.sectionLabel}>
          Notifications
        </Text>
        <IPhoneAppCard />

        <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>
              Push notifications
            </Text>

            <Text style={styles.rowDescription}>
              {Platform.OS === "web"
                ? "Manage push notifications in the iOS or Android app."
                : "Receive compliance deadline reminders on this device."}
            </Text>
          </View>

          {Platform.OS !== "web" && (
            <Switch
              value={notificationsEnabled}
              onValueChange={updateNotificationStatus}
              disabled={savingNotifications}
              trackColor={{
                false: "#D3D1C7",
                true: "#7DA35A",
              }}
              thumbColor="#FFFFFF"
            />
          )}
        </View>
        <View style={styles.notificationSchedule}>
          <Text style={styles.notificationScheduleTitle}>
            When reminders are sent
          </Text>
          <Text style={styles.notificationScheduleText}>
            We check deadlines daily at 11:00 AM Pacific Time. Most requirements notify you 15 days before, 5 days before, and on the due date.
          </Text>
          <Text style={styles.notificationScheduleText}>
            FMCSA Portal maintenance and quarterly IFTA notify you 5 days before and on the due date. Short custom cycles also use fewer reminders to avoid repeated alerts.
          </Text>
        </View>
      </View>


        <Text style={styles.sectionLabel}>
        {billingStatus === "free" ? "Tracking app" : "App subscription"}
      </Text>

      <View style={styles.card}>
        <SettingsRow
          label="Current plan"
          value={billingStatus === "free" ? managedBilling?.servicePlanVersion === 2 && ["active", "trialing", "past_due"].includes(managedBilling.status || "")
            ? `Free app + ${managedBilling.plan === "assisted" ? "Assisted Tracking" : "Managed Support"}` : "Free self-managed tracking"
            : managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "")
            ? appEndScheduled ? "App access and managed support ending"
              : managedBilling.cancelAtPeriodEnd ? "App access · managed support ending"
              : managedRequestStatus === "paid_awaiting_start" ? "App access + managed setup in progress"
              : "App access with managed support" : appEndScheduled ? "App access ending" : "Self-managed app access"}
        />

        <SettingsRow
          label={billingStatus === "free" ? "App access" : "Subscription status"}
          value={v2PaidHelp ? "Included · active" : billingStatusLabel}
          valueColor={billingStatusColor}
        />
        {cancellationDateLabel && (
        <SettingsRow
          label="Subscription ends"
          value={cancellationDateLabel}
          valueColor="#854F0B"
        />
      )}

            {billingStatus === "trialing" &&
          trialEndLabel &&
          !cancellationDateLabel && (
            <SettingsRow
              label="Trial ends"
              value={trialEndLabel}
            />
          )}

      {billingStatus === "trialing" && !appEndScheduled &&
        <SettingsRow label="App charge during trial" value="$0.00" />}
      {!v2PaidHelp && <SettingsRow
        label={billingStatus === "free" ? "App monthly price"
          : billingStatus === "trialing" ? "Estimated app price after trial" : "Estimated app monthly price"}
        value={estimatedMonthlyAmount}
      />}
      {billingStatus === "trialing" && managedBilling && ["active", "trialing"].includes(managedBilling.status || "") &&
        <Text style={{ paddingHorizontal: 16, paddingBottom: 16, color: "#555", fontSize: 13, lineHeight: 19 }}>
          The free trial covers app access only. Managed support has a separate paid charge.
        </Text>}

      {Platform.OS === "web" && (
        <>
        <SettingsRow
          label="Active drivers"
          value={String(activeDriverCount)}
        />

        {!v2PaidHelp && <SettingsRow
          label="Pricing"
          value={billingStatus === "free" ? "Free tracking for your company, drivers, and equipment"
            : `$2 company + $1 x ${activeDriverCount}`}
        />}

        {billingStatus !== "free" && <Text style={{ padding: 16, color: "#555", fontSize: 13, lineHeight: 19 }}>
          {managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "")
            ? appEndScheduled ? "App access and managed support are scheduled to end at the dates shown. Use this Stripe page for payment methods and invoices."
              : "Use this Stripe page for payment methods and invoices. To end managed support or both services, use the separate actions below."
            : "Manage your app subscription, payment method, and invoices in Stripe."}
        </Text>}
        {billingStatus !== "free" && <SettingsRow
        label={managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "")
          ? "Payment methods and invoices" : "Manage app subscription"}
        value={
          openingBillingPortal
            ? "Opening..."
            : undefined
        }
        showDivider={false}
        onPress={
          openingBillingPortal
            ? undefined
            : handleManageBilling
        }
      />}
        </>
      )}
      </View>

      {billingStatus === "free" && servicePlansV2Enabled && <>
        <Text style={styles.sectionLabel}>{v2PaidHelp ? "Paid help" : "Optional help"}</Text>
        <View style={styles.card}>
          {managedBilling?.servicePlanVersion === 2 && ["active", "trialing", "past_due"].includes(managedBilling.status || "") && <>
            <SettingsRow label={managedBilling.plan === "assisted" ? "Assisted Tracking" : "Managed Support"}
              value={managedBilling.status === "past_due" ? "Payment needs attention"
                : managedBilling.cancelAtPeriodEnd ? "Ending at paid period end"
                : managedBilling.setupStatus === "complete" ? "Active" : "Paid · setup in progress"} />
            <SettingsRow label="Paid help monthly charge"
              value={`$${((managedBilling.monthlyAmountCents || 0) / 100).toFixed(2)}`} />
            <SettingsRow label="Payment methods and invoices"
              value={openingBillingPortal ? "Opening secure billing…" : "Open Stripe billing"}
              onPress={openingBillingPortal ? undefined : () => { void handlePaidHelpBilling(); }} />
            <Text style={{ padding: 16, color: "#555", fontSize: 13, lineHeight: 19 }}>
              The app remains free. This is the only recurring charge for your paid help. Ending paid help keeps your free dashboard and records.
            </Text>
            {managedBilling.firstPaymentRefunded && <Text style={{ padding: 16, color: "#8a3b00", fontSize: 13, lineHeight: 19 }}>
              {managedBilling.cancelAtPeriodEnd
                ? "Your first payment was fully refunded. Paid help remains active until the end date shown below and is scheduled not to renew. The one-time setup fee is no longer marked paid."
                : "Your first payment was fully refunded. Paid help remains active and may renew until you end it. The one-time setup fee is no longer marked paid."}
            </Text>}
            {managedBilling.cancelAtPeriodEnd
              ? <SettingsRow label="Paid help ends"
                  value={managedBilling.cancelAt?.toDate?.()?.toLocaleDateString() || "At the end of your paid period"} />
              : <SettingsRow label="End paid help only"
                  value={endingManaged ? "Scheduling…" : "Keep free app, records, and reminders"}
                  onPress={endingManaged ? undefined : () => { void endPaidHelpV2(); }} />}
          </>}
          {Platform.OS === "web" && <SettingsRow label="Assisted Tracking or Managed Support"
            value="Review your plan, quote, and setup"
            onPress={() => router.push({ pathname: "/(app)/service-plan" as any, params: { from: "settings" } })} />}
          {Platform.OS === "web" && <SettingsRow label="Prepare a driver's DQ file"
            value="$99 once per driver · no change to your monthly plan"
            onPress={() => router.push("/(app)/dq-file-setup" as any)} />}
          {Platform.OS === "web" && <SettingsRow label="File my UCR"
            value="Request a one-time UCR filing review; see official and service fees separately"
            onPress={() => router.push("/(app)/ucr-service" as any)} />}
          {Platform.OS === "web" && managedBilling?.servicePlanVersion !== 2 && <SettingsRow label="Optional account setup"
            value="A one-time $99 service · no monthly app charge"
            showDivider={false}
            onPress={() => router.push({ pathname: "/(app)/service-plan" as any, params: { from: "settings", setup: "offer" } })} />}
        </View>
      </>}

      {billingStatus !== "free" && (managedAvailable === true || !!managedBilling) && <>
      <Text style={styles.sectionLabel}>Managed support · optional service</Text>
      <View style={styles.card}>
        <SettingsRow label="Managed support" value={managedBilling?.status === "active" || managedBilling?.status === "trialing"
          ? managedBilling.cancelAtPeriodEnd ? "Ending at period end"
            : managedRequestStatus === "paid_awaiting_start" ? "Paid · setup in progress" : "Active"
          : managedBilling?.status === "past_due" ? "Payment needs attention"
          : "Not active"} />
        {managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          Number.isFinite(managedBilling.monthlyAmountCents) && <SettingsRow
          label="Managed support monthly charge" value={`$${((managedBilling.monthlyAmountCents || 0) / 100).toFixed(2)}`} />}
        {managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          Number.isFinite(managedBilling.monthlyAmountCents) && <SettingsRow
          label={billingStatus === "trialing"
            ? "Estimated app + managed after trial"
            : managedBilling.cancelAtPeriodEnd ? "Current app + managed monthly total" : "Estimated app + managed monthly total"}
          value={`$${((estimatedMonthlyAmountCents + (managedBilling.monthlyAmountCents || 0)) / 100).toFixed(2)}`} />}
        {managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          managedBilling.cancelAtPeriodEnd && !appEndScheduled && <SettingsRow
          label="Estimated app monthly price after managed support ends"
          value={estimatedMonthlyAmount} />}
        {managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          !Number.isFinite(managedBilling.monthlyAmountCents) && managedQuotedMonthly !== null &&
          <SettingsRow label="Quoted first-year managed price" value={`$${managedQuotedMonthly}/month`} />}
        <Text style={{ padding: 16, color: "#555", fontSize: 13, lineHeight: 19 }}>
          {appEndScheduled
            ? "Both app access and managed support are scheduled to end. Your account and records are not deleted."
            : managedBilling?.status === "canceled" && managedRequestStatus === "requested"
              ? "Your previous managed plan has ended. Your new request is being reviewed for a fresh quote. Your app subscription and dashboard remain active. No managed charge has restarted."
            : billingStatus === "trialing"
              ? "Managed support is billed during your app trial. The combined amount above is an estimate after the app trial ends, assuming the same active units and managed scope. Ending managed support keeps your app trial, dashboard, records, and reminders available."
              : "Managed support is optional hands-on help with its own charge. It may share one Stripe subscription with app access when you chose both at signup. Ending managed support keeps your app subscription, dashboard, records, and reminders available."}
        </Text>
        {managedBilling?.status === "canceled" && managedRequestStatus === "requested" &&
          <SettingsRow label="New managed request" value="Received · awaiting quote"
            onPress={() => router.push("/(app)/managed-tracking" as any)} />}
        {managedRequestStatus === "paid_awaiting_start" && <Text style={{ paddingHorizontal: 16, paddingBottom: 16, color: "#555", fontSize: 13, lineHeight: 19 }}>
          Billing has begun. We are verifying your records and agreement before managed coverage starts. Your app dashboard is available during setup.
        </Text>}
        {managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          managedBilling.cancelAtPeriodEnd && <SettingsRow label="Managed support ends"
          value={managedBilling.cancelAt?.toDate?.()?.toLocaleDateString() || "At the end of your paid period"} />}
        {Platform.OS === "web" && <SettingsRow label="View managed scope and pricing"
          onPress={() => router.push("/(app)/managed-tracking" as any)} />}
        {!!managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          !managedBilling.cancelAtPeriodEnd && !appEndScheduled && <SettingsRow label="End managed support only"
            value={endingManaged ? "Scheduling…" : billingStatus === "trialing" ? "Keep app trial and dashboard" : "Keep app access"} showDivider={false}
            onPress={endingManaged ? undefined : () => { void endManagedSupport(); }} />}
        {Platform.OS === "web" && !!managedBilling && ["active", "trialing", "past_due"].includes(managedBilling.status || "") &&
          !appEndScheduled && <SettingsRow label="End all services"
            value={endingAll ? "Scheduling…" : "End app access and managed support"} showDivider={false}
            onPress={endingAll ? undefined : () => { void endAllServices(); }} />}
      </View>
      </>}

      <>
        <Text style={styles.sectionLabel}>
          Referral Rewards
        </Text>

        <View style={styles.card}>
        <SettingsRow
          label="Your referral code"
          value={
            loadingReferralCode
              ? "Loading..."
              : referralCode || "Get code"
          }
          onPress={
            loadingReferralCode
              ? undefined
              : () => {
                  void loadReferralCode();
                }
          }
        />
        {!!referralError && <Text style={{ paddingHorizontal: 16, paddingBottom: 12, color: "#B03826" }}>{referralError}</Text>}

        <SettingsRow label="Referral terms — getting a code accepts them"
          onPress={() => Platform.OS === "web" ? router.push("/referrals")
            : void Linking.openURL(isStaging
              ? "https://weheartpaperwork-staging.web.app/referrals"
              : "https://weheartpaperwork.com/referrals")} />
        {Platform.OS === "web" && <SettingsRow label="Rewards and payout balances" value={rewardSummary} onPress={() => { void loadRewardSummary(); }} />}
        <Text style={{ padding: 16, color: "#555", fontSize: 13, lineHeight: 18 }}>
          Your shared message discloses that you may receive a referral reward. Getting or sharing a code accepts the current Referral Rewards terms. Rewards apply only to direct qualifying referrals.
        </Text>

        <SettingsRow
          label="Share referral link"
          value={
            loadingReferralCode
              ? "Preparing..."
              : referralCode
                ? Platform.OS === "web"
                  ? "Copy link"
                  : "Open share options"
                : Platform.OS === "web"
                  ? "Create link"
                  : "Create code and share"
          }
          showDivider={false}
          onPress={
            loadingReferralCode
              ? undefined
              : () => {
                  void handleShareReferralLink();
                }
          }
        />
      </View>
        </>
        <Text style={styles.sectionLabel}>
          Support
        </Text>

        <View style={styles.card}>
          <SettingsRow
            label="Help shape We Heart Paperwork"
            value="Send feedback directly to Aaron"
            onPress={() => router.push("/(app)/feedback" as any)}
          />
          {Platform.OS === "web" && billingStatus !== "free" &&
            (managedAvailable === true || !!managedBilling) && <SettingsRow
            label="Managed support options"
            value="Choose areas or check your request"
            onPress={() => router.push("/(app)/managed-tracking" as any)}
          />}

          <SettingsRow
            label="Leave a verified customer review"
            onPress={() => router.push("/review" as any)}
          />

          <SettingsRow
            label="Support"
            onPress={() =>
              router.push("/support")
            }
          />

          <SettingsRow
            label="Privacy Policy"
            onPress={() =>
              router.push("/privacy")
            }
          />

          <SettingsRow
            label="App version"
            value={appVersion}
            showDivider={false}
          />
        </View>

        <Text style={styles.sectionLabel}>
  Account management
</Text>

        <View style={styles.card}>
          <SettingsRow
            label="Delete account"
            value={
              deletingAccount
                ? "Deleting..."
                : "Permanent"
            }
            valueColor="#A32D2D"
            showDivider={false}
            onPress={
              deletingAccount
                ? undefined
                : handleDeleteAccount
            }
          />
        </View>
      </ScrollView>
      <Modal
    visible={companyNameModalOpen}
    transparent
    animationType="fade"
    presentationStyle="overFullScreen"
    onRequestClose={() => {
    if (!savingCompanyName) {
      setCompanyNameModalOpen(false);
    }
  }}
>
  <KeyboardAvoidingView
    behavior="padding"
    enabled={Platform.OS === "ios"}
    style={styles.modalBackdrop}
  >
    <View style={styles.modalCard}>
      <Text style={styles.modalTitle}>
        Company name
      </Text>

      <TextInput
        value={companyNameDraft}
        onChangeText={setCompanyNameDraft}
        placeholder="Enter company name"
        autoCapitalize="words"
        autoCorrect={false}
        editable={!savingCompanyName}
        style={styles.modalInput}
      />

      <View style={styles.modalActions}>
        <TouchableOpacity
          disabled={savingCompanyName}
          onPress={() =>
            setCompanyNameModalOpen(false)
          }
          style={styles.modalCancelButton}
        >
          <Text style={styles.modalCancelText}>
            Cancel
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          disabled={savingCompanyName}
          onPress={saveCompanyName}
          style={[
            styles.modalSaveButton,
            savingCompanyName && styles.disabledButton,
          ]}
        >
          <Text style={styles.modalSaveText}>
            {savingCompanyName ? "Saving..." : "Save"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  </KeyboardAvoidingView>
</Modal>

<Modal
  visible={usdotModalOpen}
  transparent
  animationType="fade"
  presentationStyle="overFullScreen"
  onRequestClose={() => {
    if (!savingUsdot) {
      setUsdotModalOpen(false);
    }
  }}
>
  <KeyboardAvoidingView
    behavior="padding"
    enabled={Platform.OS === "ios"}
    style={styles.modalBackdrop}
  >
    <View style={styles.modalCard}>
      <Text style={styles.modalTitle}>
        USDOT Number
      </Text>

      <TextInput
        value={usdotDraft}
        onChangeText={setUsdotDraft}
        placeholder="Enter USDOT Number"
        keyboardType="number-pad"
        editable={!savingUsdot}
        style={styles.modalInput}
      />
      {!!usdotError && <Text style={{ color: "#B03826" }}>{usdotError}</Text>}

      <View style={styles.modalActions}>
        <TouchableOpacity
          disabled={savingUsdot}
          onPress={() => setUsdotModalOpen(false)}
          style={styles.modalCancelButton}
        >
          <Text style={styles.modalCancelText}>
            Cancel
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          disabled={savingUsdot}
          onPress={saveUsdotNumber}
          style={[
            styles.modalSaveButton,
            savingUsdot && styles.disabledButton,
          ]}
        >
          <Text style={styles.modalSaveText}>
            {savingUsdot ? "Saving..." : "Save"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  </KeyboardAvoidingView>
</Modal>

<Modal
  visible={phoneModalOpen}
  transparent
  animationType="fade"
  presentationStyle="overFullScreen"
  onRequestClose={() => {
    if (!savingPhone) {
      setPhoneModalOpen(false);
    }
  }}
>
  <KeyboardAvoidingView
    behavior="padding"
    enabled={Platform.OS === "ios"}
    style={styles.modalBackdrop}
  >
    <View style={styles.modalCard}>
      <Text style={styles.modalTitle}>
        Phone number
      </Text>

      <TextInput
        value={phoneDraft}
        onChangeText={setPhoneDraft}
        placeholder="Enter company phone number"
        keyboardType="phone-pad"
        autoCorrect={false}
        editable={!savingPhone}
        style={styles.modalInput}
      />

      <View style={styles.modalActions}>
        <TouchableOpacity
          disabled={savingPhone}
          onPress={() => setPhoneModalOpen(false)}
          style={styles.modalCancelButton}
        >
          <Text style={styles.modalCancelText}>
            Cancel
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          disabled={savingPhone}
          onPress={savePhoneNumber}
          style={[
            styles.modalSaveButton,
            savingPhone && styles.disabledButton,
          ]}
        >
          <Text style={styles.modalSaveText}>
            {savingPhone ? "Saving..." : "Save"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  </KeyboardAvoidingView>
</Modal>

<Modal
  visible={emailModalOpen}
  transparent
  animationType="fade"
  presentationStyle="overFullScreen"
  onRequestClose={() => {
    if (!savingEmail) {
      setEmailModalOpen(false);
    }
  }}
>
  <KeyboardAvoidingView
    behavior="padding"
    enabled={Platform.OS === "ios"}
    style={styles.modalBackdrop}
  >
    <View style={styles.modalCard}>
      <Text style={styles.modalTitle}>
        Change login email
      </Text>

      <Text style={styles.modalDescription}>
        We'll send a verification link to the new address.
      </Text>

      <TextInput
        value={emailDraft}
        onChangeText={setEmailDraft}
        placeholder="Enter new email address"
        placeholderTextColor="#9A9890"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!savingEmail}
        style={styles.modalInput}
      />

      <View style={styles.modalActions}>
        <TouchableOpacity
          disabled={savingEmail}
          onPress={() => setEmailModalOpen(false)}
          style={styles.modalCancelButton}
        >
          <Text style={styles.modalCancelText}>
            Cancel
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          disabled={savingEmail}
          onPress={saveLoginEmail}
          style={[
            styles.modalSaveButton,
            savingEmail && styles.disabledButton,
          ]}
        >
          <Text style={styles.modalSaveText}>
            {savingEmail ? "Sending..." : "Send verification"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  </KeyboardAvoidingView>
</Modal>

<Modal
  visible={rewardDetailsOpen}
  transparent
  animationType="fade"
  onRequestClose={() => setRewardDetailsOpen(false)}
>
  <View style={styles.modalBackdrop}>
    <View style={styles.modalCard}>
      <Text style={styles.modalTitle}>Rewards and payout balances</Text>

      {loadingRewardDetails ? (
        <Text style={styles.modalDescription}>Loading your referral balances…</Text>
      ) : rewardDetails ? (
        <>
          <View style={styles.rewardBalanceRow}>
            <Text style={styles.rewardBalanceLabel}>Companies referred</Text>
            <Text style={styles.rewardBalanceAmount}>{rewardDetails.directReferralCount}</Text>
          </View>
          {[
            ["Pending (30-day hold)", rewardDetails.pendingCents],
            ["Under review", rewardDetails.heldCents],
            ["Available", rewardDetails.availableCents],
            ["Reserved for payout", rewardDetails.reservedCents],
            ["Paid", rewardDetails.paidCents],
          ].map(([label, cents]) => (
            <View key={String(label)} style={styles.rewardBalanceRow}>
              <Text style={styles.rewardBalanceLabel}>{label}</Text>
              <Text style={styles.rewardBalanceAmount}>
                ${((cents as number) / 100).toFixed(2)}
              </Text>
            </View>
          ))}

          <Text style={styles.rewardStatusText}>
            {!rewardDetails.accountingActive
              ? "Reward accounting is awaiting activation."
              : rewardDetails.payoutsActive
                ? "Payout processing is active. Available balances require at least $25 and verification before payment."
                : "Rewards are being tracked. Payout processing will begin after the payment program is activated."}
          </Text>
        </>
      ) : (
        <Text style={styles.modalDescription}>
          We couldn’t load your balances. Close this window and try again.
        </Text>
      )}

      <View style={styles.modalActions}>
        <TouchableOpacity
          style={styles.modalSaveButton}
          onPress={() => setRewardDetailsOpen(false)}
        >
          <Text style={styles.modalSaveText}>Close</Text>
        </TouchableOpacity>
      </View>
    </View>
  </View>
</Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#F6F5F0",
  },
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 48,
  },
  header: {
    marginBottom: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#25241F",
  },
  subtitle: {
    marginTop: 6,
    maxWidth: 480,
    fontSize: 14,
    lineHeight: 20,
    color: "#706E68",
  },
  sectionLabel: {
    marginTop: 20,
    marginBottom: 8,
    marginLeft: 4,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.7,
    textTransform: "uppercase",
    color: "#706E68",
  },
  card: {
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E5E3DA",
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
  },
  switchRow: {
    minHeight: 76,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  switchText: {
    flex: 1,
    paddingRight: 12,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: "#25241F",
  },
  rowDescription: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    color: "#706E68",
  },
  notificationSchedule: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 15,
    borderTopWidth: 1,
    borderTopColor: "#ECEAE4",
    backgroundColor: "#F8FAF5",
  },
  notificationScheduleTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#27500A",
  },
  notificationScheduleText: {
    marginTop: 5,
    fontSize: 12,
    lineHeight: 17,
    color: "#5E5C55",
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    backgroundColor: "rgba(0, 0, 0, 0.35)",
  },

  modalCard: {
    width: "100%",
    maxWidth: 420,
    padding: 20,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E3DA",
  },

  modalTitle: {
    marginBottom: 14,
    fontSize: 20,
    fontWeight: "700",
    color: "#25241F",
  },

  modalInput: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: "#D3D1C7",
    borderRadius: 8,
    fontSize: 16,
    color: "#25241F",
    backgroundColor: "#FFFFFF",
  },

  modalActions: {
    marginTop: 18,
    flexDirection: "row",
    justifyContent: "flex-end",
  },

  modalCancelButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },

  modalCancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#706E68",
  },

  modalSaveButton: {
    marginLeft: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#27500A",
  },

  modalSaveText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
  },

  disabledButton: {
    opacity: 0.6,
  },

  modalDescription: {
  marginTop: -6,
  marginBottom: 14,
  fontSize: 13,
  lineHeight: 18,
  color: "#706E68",
},

  rewardBalanceRow: {
    minHeight: 42,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E5E3DA",
  },
  rewardBalanceLabel: {
    flex: 1,
    paddingRight: 12,
    fontSize: 14,
    color: "#55534D",
  },
  rewardBalanceAmount: {
    fontSize: 15,
    fontWeight: "700",
    color: "#25241F",
  },
  rewardStatusText: {
    marginTop: 16,
    fontSize: 13,
    lineHeight: 18,
    color: "#706E68",
  },

});
