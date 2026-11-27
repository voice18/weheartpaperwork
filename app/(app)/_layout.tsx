import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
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

export default function AppLayout() {
  const pathname = usePathname();

  const [isAuthenticated, setIsAuthenticated] =
  useState(false);
  const [billingLoaded, setBillingLoaded] =
    useState(false);

  const [billing, setBilling] =
    useState<CarrierBilling | null>(null);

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
      if (Platform.OS === "web" && ["/owner-managed", "/owner-service-plans"].includes(window.location.pathname)) {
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
          if (snapshot.metadata.fromCache) return;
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
    router.replace(["/owner-managed", "/owner-service-plans"].includes(pathname)
      ? { pathname: "/(auth)/login", params: { returnTo: pathname } }
      : "/(auth)/login");
    return;
  }

  if (Platform.OS === "web" && ["/owner-managed", "/owner-service-plans"].includes(pathname)) return;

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
  if (!isAuthenticated || (!billingLoaded && !canShowPlanChoice)) {
  return (
    <View style={styles.loadingScreen}>
      <ActivityIndicator size="large" />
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
});
