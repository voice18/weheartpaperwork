import React, {
  useEffect,
  useState,
} from "react";
import {
  Alert,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  doc,
  onSnapshot,
} from "firebase/firestore";
import { router } from "expo-router";
import { onAuthStateChanged, signOut } from "firebase/auth";
import * as Linking from "expo-linking";
import { httpsCallable } from "firebase/functions";

import {
  auth,
  db,
  functions,
  isStaging,
  servicePlansV2Enabled,
} from "../../lib/firebase";

export default function SubscriptionRequiredScreen() {
  const [isStartingTrial, setIsStartingTrial] =
    useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [hasUsedTrial, setHasUsedTrial] =
  useState(false);

  const [billingStatus, setBillingStatus] =
  useState<string | null>(null);

  const [isBillingLoading, setIsBillingLoading] =
  useState(true);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [hasRequestedBillingRefresh, setHasRequestedBillingRefresh] =
    useState(false);
  useEffect(() => {
    if (Platform.OS !== "web" || !auth.currentUser) return;
    let active = true;
    void httpsCallable<Record<string, never>, { quote: { signupQuote?: boolean; status?: string } | null }>(
      functions, "getManagedServiceQuote")({}).then(result => {
      if (active && result.data.quote?.signupQuote && ["quoted", "accepted", "paid_awaiting_start"].includes(
        result.data.quote.status || "")) router.replace("/(app)/managed-tracking" as any);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

useEffect(() => {
  const unsubscribe = onAuthStateChanged(auth, user => {
    setAccountEmail(user?.email ?? null);
    if (!user || hasRequestedBillingRefresh) return;
    setHasRequestedBillingRefresh(true);

    const refreshBillingStatus = httpsCallable<
      Record<string, never>,
      { repaired: boolean; status?: string; reason?: string }
    >(functions, "refreshBillingStatus");

    void refreshBillingStatus({}).catch((error) => {
      // The Firestore listener below remains the source of truth for routing.
      console.error("Unable to refresh billing status:", error);
    });
  });
  return unsubscribe;
}, [hasRequestedBillingRefresh]);

useEffect(() => {
  const user = auth.currentUser;

  if (!user) {
    setIsBillingLoading(false);
    return;
  }

  const userRef = doc(
    db,
    "users",
    user.uid
  );

  let unsubscribeCarrier:
    | (() => void)
    | null = null;

  const unsubscribeUser = onSnapshot(
    userRef,
    (userSnapshot) => {
      const carrierId =
        userSnapshot.data()?.carrierId;

      if (
        !carrierId ||
        typeof carrierId !== "string"
      ) {
        setIsBillingLoading(false);
        return;
      }

      unsubscribeCarrier?.();

      const carrierRef = doc(
        db,
        "carriers",
        carrierId
      );

      unsubscribeCarrier = onSnapshot(
        carrierRef,
        (carrierSnapshot) => {
          if (carrierSnapshot.metadata.fromCache) return;
          const billing =
            carrierSnapshot.data()?.billing;

          const currentBillingStatus =
            typeof billing?.status === "string"
              ? billing.status
              : null;

          if (
            currentBillingStatus === "free" ||
            currentBillingStatus === "trialing" ||
            currentBillingStatus === "active"
          ) {
            router.replace("/(app)/dashboard");
            return;
          }

          const trialPreviouslyUsed =
            billing?.hasUsedTrial === true ||
            billing?.trialEndsAt != null;

          setHasUsedTrial(
            trialPreviouslyUsed
          );

          setBillingStatus(currentBillingStatus);

          setIsBillingLoading(false);
        },
        (error) => {
          console.error(
            "Unable to read carrier billing:",
            error
          );

          setIsBillingLoading(false);
        }
      );
    },
    (error) => {
      console.error(
        "Unable to read user account:",
        error
      );

      setIsBillingLoading(false);
    }
  );

  return () => {
    unsubscribeUser();
    unsubscribeCarrier?.();
  };
}, [accountEmail]);

    const isPastDue =
  billingStatus === "past_due" ||
  billingStatus === "unpaid";

const planTitle = hasUsedTrial
  ? isPastDue
    ? "Restore access to your dashboard"
    : "Restart your subscription"
  : "Manage your compliance with confidence";

const planDescription = hasUsedTrial
  ? isPastDue
    ? "We could not process your previous payment. Continue to Stripe to update your payment information and restore access."
    : "Your previous subscription has ended. Restart your subscription to regain access to your compliance dashboard."
  : "Start with a 14-day free trial. After the trial, the dashboard is $2 per month plus $1 per active driver.";

const checkoutButtonLabel = hasUsedTrial
  ? isPastDue
    ? "Restore Subscription"
    : "Restart Subscription"
  : "Start 14-day free trial";

const billingNote = hasUsedTrial
  ? "$2 per month plus $1 per active driver. Billing begins immediately."
  : "A payment method is required. You can manage or cancel your subscription through the app.";

  async function handleLogout() {
    try {
      await signOut(auth);
      router.replace("/(auth)/login");
    } catch (error) {
      console.error("Unable to log out:", error);

      Alert.alert(
        "Unable to log out",
        "Please try again."
      );
    }
  }

  async function handleCheckout() {
    if (Platform.OS !== "web") {
      return;
    }

    if (isStartingTrial) {
      return;
    }

    try {
      setIsStartingTrial(true);
      setCheckoutError(null);

      const createCheckoutSession = httpsCallable<
        { returnOrigin?: string },
        {
          url: string;
          activeDriverCount: number;
          estimatedMonthlyAmountCents: number;
        }
      >(
        functions,
        "createCheckoutSession"
      );

      const result =
        await createCheckoutSession({
          returnOrigin:
            Platform.OS === "web" && typeof window !== "undefined"
              ? window.location.origin
              : undefined,
        });

      const {
        url,
        activeDriverCount,
        estimatedMonthlyAmountCents,
      } = result.data;

      if (!url) {
        throw new Error(
          "Stripe did not return a Checkout URL."
        );
      }

      console.log(
        "Checkout session returned:",
        {
          activeDriverCount,
          estimatedMonthlyAmountCents,
          url,
        }
      );

      if (typeof window !== "undefined") {
        window.location.assign(url);
      } else {
        await Linking.openURL(url);
      }
    } catch (error: any) {
      console.error(
        "Unable to open checkout:",
        error
      );

      const message =
        typeof error?.details === "string"
          ? error.details
          : typeof error?.message === "string"
            ? error.message
            : "Checkout is not available right now.";

      setCheckoutError(message);
    } finally {
      setIsStartingTrial(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={
          styles.scrollContent
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.container}>
          <View style={styles.heroCard}>
            <Text style={styles.eyebrow}>
              WE HEART PAPERWORK
            </Text>

            <Text style={styles.title}>
              Keep your trucks working.
            </Text>

            <Text style={styles.subtitle}>
              Not your evenings buried in paperwork.
            </Text>

            <Text style={styles.description}>
              Running a trucking company is hard
              enough without worrying about missed
              DOT paperwork. We Heart Paperwork
              helps organize company, driver,
              truck, and trailer requirements so
              you know what is due, what is coming
              next, and what needs attention.
            </Text>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              What you get
            </Text>

            <View style={styles.benefitsCard}>
              <BenefitRow
                title="Company compliance"
                description="See company requirements and deadlines in one place."
              />

              <BenefitRow
                title="Driver compliance"
                description="Track requirements and records for each active driver."
              />

              <BenefitRow
                title="Deadline monitoring"
                description="Know what is approaching before it becomes overdue."
              />

              <BenefitRow
                title="Organized records"
                description="Keep compliance dates, status, reminders, and completion history together in one place."
                showDivider={false}
              />
            </View>
          </View>

          {Platform.OS === "web" ? (
          <View style={styles.planCard}>
            {isStaging ? (
              <View style={styles.stagingBadge}>
                <Text style={styles.stagingBadgeText}>
                  CLOSED TESTING · STAGING
                </Text>
              </View>
            ) : null}

            <Text style={styles.planLabel}>
              COMPLIANCE DASHBOARD
            </Text>

            {accountEmail ? (
              <Text style={styles.billingNote}>Signed in as {accountEmail}</Text>
            ) : null}

            <Text style={styles.planTitle}>
            {planTitle}
          </Text>

            <Text style={styles.planDescription}>
            {isBillingLoading
              ? "Checking your subscription..."
              : planDescription}
          </Text>

            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={checkoutButtonLabel}
              style={[
                styles.primaryButton,
                (isStartingTrial ||
            isBillingLoading) &&
            styles.primaryButtonDisabled,
              ]}
              onPress={handleCheckout}
              activeOpacity={0.85}
              disabled={
                isStartingTrial ||
                isBillingLoading
              }
            >
              <Text style={styles.primaryButtonText}>
                {isBillingLoading
                ? "Checking subscription..."
                : isStartingTrial
                  ? "Preparing checkout..."
                  : checkoutButtonLabel}
              </Text>
            </TouchableOpacity>

            {checkoutError ? (
              <Text accessibilityRole="alert" style={styles.checkoutError}>
                {checkoutError}
              </Text>
            ) : null}

            <Text style={styles.billingNote}>
              {billingNote}
            </Text>

            {isStaging ? (
              <Text style={styles.stagingNote}>
                This test build uses the staging account and staging checkout. It does not subscribe you to the live service. Use card 4242 4242 4242 4242, any future expiration date, and any CVC.
              </Text>
            ) : null}
          </View>
          ) : (
            <View style={styles.planCard}>
              <Text style={styles.planLabel}>ACCOUNT ACCESS</Text>
              <Text style={styles.planTitle}>This account does not currently have access.</Text>
              <Text style={styles.planDescription}>
                {isStaging ? "This staging account needs completed company setup and a plan choice. The Free app needs no card. Sign in with the same email you used on the staging website. For help, contact support." : servicePlansV2Enabled ? "Complete company setup at weheartpaperwork.com and choose the Free app, then sign in here with the same email. Paid help is optional. For an older paid account, check that you used the same email as the website." : "This companion app uses the account you set up at weheartpaperwork.com. Access requires completed company setup and an active trial or subscription on that account. Downloading the app alone does not activate access. If your company already has access, confirm that you signed in with the same email you use on the website. For help, contact support."}
              </Text>
              <TouchableOpacity
                accessibilityRole="link"
                accessibilityLabel="Email We Heart Paperwork support"
                style={styles.primaryButton}
                onPress={() => void Linking.openURL("mailto:aaron@weheartpaperwork.com?subject=We%20Heart%20Paperwork%20Account%20Access")}
                activeOpacity={0.85}
              >
                <Text style={styles.primaryButtonText}>Email support</Text>
              </TouchableOpacity>
            </View>
          )}

          <TouchableOpacity
            style={styles.logoutButton}
            onPress={handleLogout}
            activeOpacity={0.75}
          >
            <Text style={styles.logoutButtonText}>
              Log out
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

type BenefitRowProps = {
  title: string;
  description: string;
  showDivider?: boolean;
};

function BenefitRow({
  title,
  description,
  showDivider = true,
}: BenefitRowProps) {
  return (
    <View
      style={[
        styles.benefitRow,
        showDivider && styles.benefitDivider,
      ]}
    >
      <View style={styles.checkCircle}>
        <Text style={styles.checkMark}>
          ✓
        </Text>
      </View>

      <View style={styles.benefitTextContainer}>
        <Text style={styles.benefitTitle}>
          {title}
        </Text>

        <Text style={styles.benefitDescription}>
          {description}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#F5F6F8",
  },

  scrollContent: {
    flexGrow: 1,
    paddingVertical: 24,
  },

  container: {
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    paddingHorizontal: 20,
  },

  heroCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 30,
    shadowColor: "#000000",
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.07,
    shadowRadius: 12,
    elevation: 3,
  },

  eyebrow: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1.3,
    color: "#68707C",
    marginBottom: 14,
  },

  title: {
    fontSize: 30,
    lineHeight: 36,
    fontWeight: "800",
    color: "#171A1F",
  },

  subtitle: {
    fontSize: 22,
    lineHeight: 29,
    fontWeight: "700",
    color: "#4F6338",
    marginTop: 4,
  },

  description: {
    fontSize: 16,
    lineHeight: 25,
    color: "#5E6672",
    marginTop: 20,
  },

  section: {
    marginTop: 26,
  },

  sectionTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#171A1F",
    marginBottom: 12,
  },

  benefitsCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingHorizontal: 20,
  },

  benefitRow: {
    flexDirection: "row",
    paddingVertical: 18,
  },

  benefitDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#D9DDE3",
  },

  checkCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#E8EEE2",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
    marginTop: 1,
  },

  checkMark: {
    fontSize: 15,
    fontWeight: "800",
    color: "#4F6338",
  },

  benefitTextContainer: {
    flex: 1,
  },

  benefitTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#252A31",
  },

  benefitDescription: {
    fontSize: 14,
    lineHeight: 20,
    color: "#68707C",
    marginTop: 3,
  },

  planCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 24,
    marginTop: 26,
    borderWidth: 1,
    borderColor: "#D9DDE3",
  },

  stagingBadge: {
    alignSelf: "flex-start",
    marginBottom: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#FFF1C7",
  },

  stagingBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    color: "#74520A",
  },

  planLabel: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.1,
    color: "#4F6338",
  },

  planTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "700",
    color: "#171A1F",
    marginTop: 9,
  },

  planDescription: {
    fontSize: 15,
    lineHeight: 23,
    color: "#5E6672",
    marginTop: 10,
    marginBottom: 22,
  },

  primaryButton: {
    minHeight: 54,
    borderRadius: 12,
    backgroundColor: "#171A1F",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
  },

  primaryButtonDisabled: {
    opacity: 0.6,
  },

  primaryButtonText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#FFFFFF",
  },

  billingNote: {
    fontSize: 12,
    lineHeight: 18,
    color: "#7A828D",
    textAlign: "center",
    marginTop: 12,
  },

  checkoutError: {
    marginTop: 12,
    color: "#9B1C1C",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },

  browserNote: {
    marginTop: 10,
    fontSize: 12,
    lineHeight: 18,
    color: "#5E6672",
    textAlign: "center",
  },

  stagingNote: {
    marginTop: 12,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "#FFF8E5",
    fontSize: 12,
    lineHeight: 18,
    color: "#74520A",
    textAlign: "center",
  },


  logoutButton: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 10,
    marginBottom: 8,
  },

  logoutButtonText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#68707C",
  },
});
