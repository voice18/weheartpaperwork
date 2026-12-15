import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  Stack,
  router,
  usePathname,
} from "expo-router";
import {
  doc,
  getDocFromServer,
  onSnapshot,
} from "firebase/firestore";

import { auth, db } from "../../lib/firebase";
import {
  onAuthStateChanged,
  signOut,
} from "firebase/auth";
import {
  CarrierBilling,
  hasBillingAccess,
} from "../../lib/billing";
import { rememberOwnerReturn } from "../../lib/ownerReturn";

async function within<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Connection timed out")), milliseconds);
    })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default function AppLayout() {
  const pathname = usePathname();
  const ownerWorkspace = Platform.OS === "web" &&
    ["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(pathname);

  const [isAuthenticated, setIsAuthenticated] =
  useState(false);
  const [billingLoaded, setBillingLoaded] =
    useState(false);

  const [billing, setBilling] =
    useState<CarrierBilling | null>(null);
  const [slowConnection, setSlowConnection] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [connectionError, setConnectionError] = useState("");

  useEffect(() => {
    if (billingLoaded) {
      setSlowConnection(false);
      setConnectionError("");
      return;
    }
    const timer = setTimeout(() => setSlowConnection(true), 12000);
    return () => clearTimeout(timer);
  }, [billingLoaded]);

  async function retryAccountCheck() {
    if (retrying) return;
    setRetrying(true);
    setConnectionError("");
    try {
      await within(auth.authStateReady(), 12000);
      const user = auth.currentUser;
      if (!user) {
        setIsAuthenticated(false);
        setBillingLoaded(true);
        return;
      }
      if (ownerWorkspace) {
        setIsAuthenticated(true);
        setBillingLoaded(true);
        return;
      }
      const snapshot = await within(getDocFromServer(doc(db, "carriers", user.uid)), 12000);
      if (!snapshot.exists()) {
        setConnectionError("We couldn't find this account. Try signing in again.");
        return;
      }
      setIsAuthenticated(true);
      setBilling((snapshot.data()?.billing as CarrierBilling) ?? null);
      setBillingLoaded(true);
    } catch {
      setConnectionError("We couldn't reach your account. Check your connection and try again.");
    } finally {
      setRetrying(false);
    }
  }

  useEffect(() => {
  let unsubscribeCarrier:
    | (() => void)
    | null = null;

  const unsubscribeAuth = onAuthStateChanged(
    auth,
    (user) => {
      unsubscribeCarrier?.();
      unsubscribeCarrier = null;

      if (!user) {
        setIsAuthenticated(false);
        setBilling(null);
        setBillingLoaded(true);
        return;
      }

      setIsAuthenticated(true);
      setBillingLoaded(false);

      // Owner authorization is enforced by the workspace using ownerAdmin.
      // Do not require a customer subscription merely to reach that check.
      if (ownerWorkspace) {
        setBilling(null);
        setBillingLoaded(true);
        return;
      }

      const carrierRef = doc(
        db,
        "carriers",
        user.uid
      );

      unsubscribeCarrier = onSnapshot(
        carrierRef,
        (snapshot) => {
          // A returning customer may use a previously verified account while
          // the fresh server check is in flight. Server changes still win.
          if (snapshot.metadata.fromCache && !(Platform.OS !== "web" && snapshot.exists() &&
              hasBillingAccess((snapshot.data()?.billing as CarrierBilling) ?? null))) return;
          if (!snapshot.exists()) {
            setBilling(null);
            setBillingLoaded(false);

            void signOut(auth).catch((error) => {
              console.error(
                "Unable to sign out after carrier removal:",
                error
              );

              setIsAuthenticated(false);
              setBillingLoaded(true);
            });

            return;
          }

          const carrierData = snapshot.data();

          setBilling(
            (carrierData?.billing as CarrierBilling) ??
              null
          );

          setBillingLoaded(true);
        },
        (error) => {
          console.error(
            "Unable to read carrier billing:",
            error
          );

          setBilling(null);
          setBillingLoaded(true);
        }
      );
    }
  );

  return () => {
    unsubscribeCarrier?.();
    unsubscribeAuth();
  };
}, []);

  useEffect(() => {
  if (!billingLoaded) {
    return;
  }

  if (!isAuthenticated) {
    if (Platform.OS === "web" && pathname === "/owner-managed") rememberOwnerReturn("/owner-managed");
    if (Platform.OS === "web" && pathname === "/owner-service-plans") rememberOwnerReturn("/owner-service-plans");
    if (Platform.OS === "web" && pathname === "/owner-ucr") rememberOwnerReturn("/owner-ucr");
    router.replace(["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(pathname)
      ? { pathname: "/(auth)/login", params: { returnTo: pathname } }
      : "/(auth)/login");
    return;
  }

  if (Platform.OS === "web" && ["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(pathname)) return;

  const hasAccess =
    hasBillingAccess(billing);

const isSubscriptionPage =
  pathname.endsWith(
    "/subscription-required"
  );
const isFirstSignup = Platform.OS === "web" && !billing?.status &&
  billing?.hasUsedTrial !== true && !billing?.trialEndsAt;
const isSignupPage = isFirstSignup &&
  (pathname.endsWith("/service-choice") || pathname.endsWith("/service-plan") ||
    pathname.endsWith("/managed-tracking") || isSubscriptionPage);

if (!hasAccess) {
  if (!isSubscriptionPage && !isSignupPage) {
    router.replace(
      isFirstSignup ? "/(app)/service-choice" : "/(app)/subscription-required"
    );
  }

  return;
}

if (hasAccess && isSubscriptionPage) {
  router.replace(
    "/(app)/dashboard"
  );
}
  }, [billing, billingLoaded, isAuthenticated, pathname]);

  // The first plan choice needs authentication, but its actions verify the
  // carrier and billing state on the server. A slow Firestore read must not
  // leave a newly created account on a spinner before it can choose Free.
  const canShowPlanChoice = Platform.OS === "web" && pathname.endsWith("/service-choice") && isAuthenticated;
  if (!isAuthenticated || (!billingLoaded && !canShowPlanChoice && !ownerWorkspace)) {
  return (
    <View style={styles.loadingScreen}>
      <ActivityIndicator size="large" />
      {slowConnection && <>
        <Text style={styles.loadingText}>Still connecting to your account.</Text>
        <Pressable style={styles.retryButton} onPress={() => { void retryAccountCheck(); }} disabled={retrying}>
          <Text style={styles.retryText}>{retrying ? "Trying…" : "Try again"}</Text>
        </Pressable>
        <Pressable style={styles.retryButton} onPress={() => { void signOut(auth); }}>
          <Text style={styles.retryText}>Sign out and switch accounts</Text>
        </Pressable>
        {!!connectionError && <Text style={styles.loadingText}>{connectionError}</Text>}
      </>}
    </View>
  );
}

  return (
    <Stack
      screenOptions={{
        headerShown: false,
      }}
    />
  );
}

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F5F6F8",
    paddingHorizontal: 24,
  },

  loadingText: {
    marginTop: 14,
    fontSize: 15,
    color: "#68707C",
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#27500A",
  },
  retryText: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
});
