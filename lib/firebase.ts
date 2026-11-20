import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import {
  getAuth,
  initializeAuth,
  getReactNativePersistence,
  type Auth,
} from "firebase/auth";
import { getFunctions } from "firebase/functions";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

const productionFirebaseConfig = {
  apiKey: "AIzaSyBSu5O0uUqn76auE4JqOEUoeHG8nljM5Zg",
  authDomain: "dot-compliance-dashboard.firebaseapp.com",
  projectId: "dot-compliance-dashboard",
  storageBucket: "dot-compliance-dashboard.firebasestorage.app",
  messagingSenderId: "1037743970765",
  appId: "1:1037743970765:web:0e49608a3d8cbb10a18c84",
};

const stagingFirebaseConfig = {
  apiKey: "AIzaSyC8FwEn8jI4Mw7EOcHeomVZHaZfFn-VcGI",
  authDomain: "weheartpaperwork-staging.firebaseapp.com",
  projectId: "weheartpaperwork-staging",
  storageBucket: "weheartpaperwork-staging.firebasestorage.app",
  messagingSenderId: "672173656801",
  appId: "1:672173656801:web:9e1f2a3525a416f23d45a0",
};

// The hostname is authoritative on the web. A previously cached bundle or an
// accidental cross-environment deploy must never send staging visitors to the
// production Firebase account (or vice versa).
const webHostname = Platform.OS === "web" && typeof window !== "undefined"
  ? window.location.hostname.toLowerCase()
  : "";
const stagingHostname = webHostname === "weheartpaperwork-staging.web.app" ||
  webHostname === "weheartpaperwork-staging.firebaseapp.com" ||
  (webHostname.startsWith("weheartpaperwork-staging--") && webHostname.endsWith(".web.app"));
const productionHostname = webHostname === "weheartpaperwork.com" ||
  webHostname === "www.weheartpaperwork.com" ||
  webHostname === "dot-compliance-dashboard.web.app" ||
  webHostname === "dot-compliance-dashboard.firebaseapp.com" ||
  (webHostname.startsWith("dot-compliance-dashboard--") && webHostname.endsWith(".web.app"));

export const appEnvironment = stagingHostname ? "staging" : productionHostname ? "production"
  : process.env.EXPO_PUBLIC_APP_ENV === "staging" ? "staging" : "production";

export const isStaging = appEnvironment === "staging";
// Production keeps the existing signup flow until the new billing release is enabled.
export const servicePlansV2Enabled = isStaging ||
  (appEnvironment === "production" && process.env.EXPO_PUBLIC_SERVICE_PLANS_V2_ENABLED === "true");

const firebaseConfig = isStaging
  ? stagingFirebaseConfig
  : productionFirebaseConfig;

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

let authInstance: Auth;

if (Platform.OS === "web") {
  authInstance = getAuth(app);
} else {
  try {
    authInstance = initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    // Handles development hot reload if Auth was already initialized.
    authInstance = getAuth(app);
  }
}

export const db = getFirestore(app);
export const auth = authInstance;
export const functions = getFunctions(app, "us-central1");
