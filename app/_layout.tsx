// app/_layout.tsx
// Root layout — initializes Firebase auth listener and notification routing.

import {
  useCallback,
  useEffect,
  useRef,
} from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { Platform } from "react-native";
import {
  doc,
  onSnapshot,
} from "firebase/firestore";
import {
  Stack,
  usePathname,
  useRootNavigationState,
  useRouter,
} from "expo-router";
import * as Notifications from "expo-notifications";
import { getIdTokenResult, onAuthStateChanged } from "firebase/auth";

import { auth, db } from "../lib/firebase";
import { syncCurrentDevicePushToken } from "../lib/syncPushToken";
import { clearOwnerReturn, hasOwnerReturn, ownerReturnPath, rememberOwnerReturn } from "../lib/ownerReturn";
import {
  hasBillingAccess,
  type CarrierBilling,
} from "../lib/billing";


Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

type PendingNotification = {
  alertType: string;
  itemIds: string;
};

export default function RootLayout() {
  const router = useRouter();
  const pathname = usePathname();

const alwaysPublicRoutes = [
  "/compliance-guide",
  "/privacy",
  "/support",
];

const webPublicRoutes = [
  "/",
  "/pricing",
  "/features",
  "/about",
  "/referrals",
  "/compliance-service-or-tracker",
  "/for-owner-operators",
  "/fmcsa-updates",
  "/tools/mcs-150-due-date-calculator",
  "/tools",
  "/reviews",
  "/review",
  "/demo",
  "/join",
  "/ucr-filing",
  "/motus-setup",
];

const isPublicRoute =
  alwaysPublicRoutes.includes(pathname) ||
  (
    Platform.OS === "web" &&
    (
      webPublicRoutes.includes(pathname) ||
      pathname === "/compliance" ||
      pathname.startsWith("/compliance/") ||
      pathname === "/how-to" ||
      pathname.startsWith("/how-to/")
    )
  );

const isAccountRoute =
  pathname === "/account";
  const rootNavigationState = useRootNavigationState();

  const pendingNotification = useRef<PendingNotification | null>(null);
  const appReady = useRef(false);
  const componentMounted = useRef(false);

  const navigationReady = Boolean(rootNavigationState?.key);
  const authRouteKey = Platform.OS === "web" ? null : pathname;

  const openDashboard = useCallback(() => {
    if (!componentMounted.current || !navigationReady) {
      return;
    }

    const pending = pendingNotification.current;

    // Authentication may refresh while a customer navigates inside the web
    // app. Only choose the dashboard from an entry route; never replace the
    // page the customer just opened (for example Settings).
    if (Platform.OS === "web" && !pending) {
      const entryRoutes = new Set(["/", "/login", "/company", "/notifications"]);
      if (!entryRoutes.has(window.location.pathname)) return;
    }
    if (Platform.OS !== "web" && !pending && pathname === "/dashboard") return;

    if (pending) {
      pendingNotification.current = null;

      router.replace({
        pathname: "/(app)/dashboard",
        params: {
          alertType: pending.alertType,
          itemIds: pending.itemIds,
        },
      });

      return;
    }

    router.replace("/(app)/dashboard");
  }, [navigationReady, pathname, router]);

  useEffect(() => {
    componentMounted.current = true;

    return () => {
      componentMounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === "web" && pathname === "/owner-managed") rememberOwnerReturn("/owner-managed");
    if (Platform.OS === "web" && pathname === "/owner-service-plans") rememberOwnerReturn("/owner-service-plans");
    if (Platform.OS === "web" && pathname === "/owner-ucr") rememberOwnerReturn("/owner-ucr");
  }, [pathname]);

  useEffect(() => {
  if (!navigationReady) {
  return;
}

if (isPublicRoute) {
  return;
}

  let effectActive = true;
  let carrierUnsubscribe: (() => void) | null = null;

  const unsubscribeAuth = onAuthStateChanged(
    auth,
    (user) => {
      const currentPath = Platform.OS === "web" ? window.location.pathname : pathname;
      carrierUnsubscribe?.();
      carrierUnsubscribe = null;

      if (
        !effectActive ||
        !componentMounted.current
      ) {
        return;
      }

      if (!user) {
        appReady.current = false;

        if (currentPath === "/owner-managed") rememberOwnerReturn("/owner-managed");
        if (currentPath === "/owner-service-plans") rememberOwnerReturn("/owner-service-plans");
        if (currentPath === "/owner-ucr") rememberOwnerReturn("/owner-ucr");

        if (currentPath === "/login") {
          return;
        }

        router.replace(["/owner-managed", "/owner-service-plans", "/owner-ucr", "/ucr-service"].includes(currentPath)
          ? { pathname: "/(auth)/login", params: { returnTo: currentPath } }
          : "/(auth)/login");
        return;
      }

      void syncCurrentDevicePushToken(user).catch(error => {
        console.log("Unable to refresh this device notification token:", error);
      });

      // Keep the web account page visible so a signed-in visitor can choose
      // whether to continue or sign out before creating a different account.
      if (Platform.OS === "web" && currentPath === "/login") {
        appReady.current = true;
        return;
      }

      // The owner workspace checks the ownerAdmin claim itself. It must remain
      // reachable even when this account has no customer subscription.
      if (Platform.OS === "web" && (["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(currentPath) || hasOwnerReturn())) {
        const destination = hasOwnerReturn() ? ownerReturnPath() : currentPath;
        void getIdTokenResult(user, true).then(token => {
          if (!effectActive || !componentMounted.current) return;
          clearOwnerReturn();
          appReady.current = true;
          if (token.claims.ownerAdmin === true) {
            if (!["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(currentPath))
              router.replace((destination === "/owner-service-plans" ? "/(app)/owner-service-plans" : destination === "/owner-ucr" ? "/(app)/owner-ucr" : "/(app)/owner-managed") as any);
          } else if (["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(currentPath)) {
            router.replace("/(app)/dashboard");
          }
        }).catch(() => {
          if (!effectActive || !componentMounted.current) return;
          clearOwnerReturn();
          appReady.current = true;
          if (["/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(currentPath))
            router.replace("/(app)/dashboard");
        });
        return;
      }

        if (isAccountRoute) {
        appReady.current = false;
        return;
      }

const carrierRef = doc(
        db,
        "carriers",
        user.uid
      );

      carrierUnsubscribe = onSnapshot(
        carrierRef,
        async (snapshot) => {
          if (
            !effectActive ||
            !componentMounted.current
          ) {
            return;
          }

          // A returning mobile customer can open their own saved dashboard
          // while Firestore reconnects. Never decide that setup or access is
          // missing from a cached snapshot; the server will correct access.
          if (snapshot.metadata.fromCache && !(Platform.OS !== "web" && snapshot.exists() &&
              snapshot.data()?.onboardingComplete === true &&
              !!snapshot.data()?.companyName?.trim?.() &&
              snapshot.data()?.businessUseConfirmed === true &&
              snapshot.data()?.businessUseTermsVersion === "2026-09-08" &&
              hasBillingAccess((snapshot.data()?.billing as CarrierBilling) ?? null))) return;

          if (!snapshot.exists()) {
            if (snapshot.metadata.fromCache) {
              return;
            }

            appReady.current = false;

            router.replace("/(onboarding)/company");

            return;
          }

          const carrierData = snapshot.data();

          const companyName =
            typeof carrierData?.companyName ===
            "string"
              ? carrierData.companyName.trim()
              : "";

          const hasConfirmedBusinessUse =
            carrierData?.businessUseConfirmed === true &&
            carrierData?.businessUseTermsVersion === "2026-09-08";

          if (!companyName || !hasConfirmedBusinessUse) {
            if (snapshot.metadata.fromCache) {
              return;
            }

            appReady.current = false;

            router.replace("/(onboarding)/company");

            return;
          }

          if (
            carrierData?.onboardingComplete !==
            true
          ) {
            if (currentPath === "/company") return;
            appReady.current = false;

            router.replace(
              "/(onboarding)/notifications"
            );
            return;
          }

          // Keep listening after a cached snapshot so a changed subscription
          // or removed account is enforced as soon as the server responds.
          if (!snapshot.metadata.fromCache) {
            carrierUnsubscribe?.();
            carrierUnsubscribe = null;
          }

          try {
            const billing =
              (carrierData?.billing as CarrierBilling) ??
              null;

            const hasAccess =
              hasBillingAccess(billing);

            if (!hasAccess) {
              appReady.current = false;
              const firstSignup = Platform.OS === "web" && !billing?.status &&
                billing?.hasUsedTrial !== true && !billing?.trialEndsAt;
              const currentPath = Platform.OS === "web" ? window.location.pathname : pathname;
              if (currentPath === "/ucr-service" || (firstSignup && ["/company", "/service-choice", "/service-plan", "/managed-tracking", "/subscription-required"].includes(currentPath)))
                return;
              router.replace(firstSignup ? "/(app)/service-choice" : "/(app)/subscription-required");

              return;
            }

            appReady.current = true;

            if (Platform.OS === "web" && hasOwnerReturn()) {
              const destination = ownerReturnPath();
              clearOwnerReturn();
              if (window.location.pathname !== destination)
                router.replace((destination === "/owner-service-plans" ? "/(app)/owner-service-plans" : destination === "/owner-ucr" ? "/(app)/owner-ucr" : "/(app)/owner-managed") as any);
              return;
            }

            const currentPath = Platform.OS === "web" ? window.location.pathname : pathname;
            if (currentPath === "/settings" || currentPath === "/review" || currentPath === "/feedback" || currentPath === "/owner-reviews" || currentPath === "/owner-managed" || currentPath === "/owner-service-plans" || currentPath === "/owner-ucr" || currentPath === "/ucr-service" || currentPath === "/managed-tracking" || currentPath === "/service-plan" || currentPath === "/service-onboarding" || ((currentPath === "/service-choice" || currentPath === "/company") && billing?.status === "free")) {
               return;
              }

            openDashboard();
          } catch (error) {
            console.log(
              "Auth routing error:",
              error
            );

            if (
              !effectActive ||
              !componentMounted.current
            ) {
              return;
            }

            appReady.current = false;

            router.replace("/(auth)/login");
          }
        },
        (error) => {
          console.log(
            "Carrier routing error:",
            error
          );

          if (
            effectActive &&
            componentMounted.current
          ) {
            appReady.current = false;

            router.replace("/(auth)/login");
          }
        }
      );
    }
  );

  return () => {
    effectActive = false;
    carrierUnsubscribe?.();
    unsubscribeAuth();
  };
}, [
  navigationReady,
  openDashboard,
  router,
  isPublicRoute,
  isAccountRoute,
  authRouteKey,
]);

  useEffect(() => {
    if (!navigationReady) {
      return;
    }

    if (Platform.OS === "web") {
      return;
    }

    let effectActive = true;

    const handleNotificationResponse = (
      response: Notifications.NotificationResponse
    ) => {
      if (!effectActive || !componentMounted.current) {
        return;
      }

      const data = response.notification.request.content.data ?? {};

      if (data.screen !== "dashboard") {
        return;
      }

      pendingNotification.current = {
        alertType: String(data.alertType ?? ""),
        itemIds: JSON.stringify(data.itemIds ?? []),
      };

      if (appReady.current) {
        openDashboard();
      }
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener(
        handleNotificationResponse
      );

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (
          response &&
          effectActive &&
          componentMounted.current
        ) {
          handleNotificationResponse(response);
        }
      })
      .catch((error) => {
        if (effectActive) {
          console.log("Initial notification response error:", error);
        }
      });

    return () => {
      effectActive = false;
      subscription.remove();
    };
  }, [navigationReady, openDashboard]);

  return (
  <KeyboardProvider>
    <SafeAreaProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(app)" />
      </Stack>
    </SafeAreaProvider>
  </KeyboardProvider>
);
}
