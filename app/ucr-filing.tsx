import Head from "expo-router/head";
import { Link } from "expo-router";
import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import PublicHeader from "../components/public/PublicHeader";
import PublicFooter from "../components/public/PublicFooter";
import { auth } from "../lib/firebase";

export default function UcrFiling() {
  const [signedIn, setSignedIn] = useState(!!auth.currentUser);
  useEffect(() => onAuthStateChanged(auth, user => setSignedIn(!!user)), []);
  return <>
    <Head><title>UCR filing help | We Heart Paperwork</title>
      <meta name="description" content="Request a review of your 2027 UCR registration. See the official fee and our service fee separately before paying." /></Head>
    <ScrollView style={styles.page}><PublicHeader /><View style={styles.main}>
      <Text style={styles.title}>We can file your UCR</Text>
      <Text style={styles.body}>Enter your USDOT number. We check whether your company needs 2027 UCR, whether it is already registered, and the right fee bracket. You see the exact official fee and our filing charge before paying.</Text>
      <Text style={styles.disclosure}>This website is not affiliated with the Unified Carrier Registration Plan. This website is operated by a private company that provides a private registration service for an additional fee. You are not required to use this site to register with the UCR Plan. You may register directly with the UCR Plan at www.ucr.gov.</Text>
      <View style={styles.card}>
        <Text style={styles.heading}>How it works</Text>
        <Text style={styles.body}>1. Request a review. No payment yet.</Text>
        <Text style={styles.body}>2. Approve the verified price and authorize us to file.</Text>
        <Text style={styles.body}>3. We file through UCR and give you the official confirmation.</Text>
        <Link href={signedIn ? "/(app)/ucr-service" as any : { pathname: "/(auth)/login", params: { returnTo: "/ucr-service" } }} asChild>
          <Pressable style={styles.button}><Text style={styles.buttonText}>{signedIn ? "Open my UCR request" : "Sign in to request a review"}</Text></Pressable>
        </Link>
        {!signedIn && <Link href={{ pathname: "/(auth)/login", params: { mode: "create", returnTo: "/ucr-service" } }} asChild><Pressable><Text style={styles.link}>New here? Create a free account</Text></Pressable></Link>}
        <Text style={styles.small}>Creating a free account returns you to the UCR request after company setup. Existing Managed Support includes UCR deadline tracking and follow-up; filing is a separate one-time service.</Text>
      </View>
      <Pressable onPress={() => void Linking.openURL("https://www.ucr.gov/")}><Text style={styles.link}>Go to the official UCR registration site</Text></Pressable>
    </View><PublicFooter /></ScrollView>
  </>;
}
const styles = StyleSheet.create({ page: { backgroundColor: "#F8F7F2" }, main: { width: "100%", maxWidth: 800, alignSelf: "center", padding: 24, gap: 20 },
  title: { fontSize: 38, fontWeight: "800", color: "#1A1915" }, heading: { fontSize: 24, fontWeight: "800", color: "#27500A" },
  body: { fontSize: 17, lineHeight: 26, color: "#333" }, small: { fontSize: 15, lineHeight: 23, color: "#444" },
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#DDDCD3", borderRadius: 16, padding: 22, gap: 12 },
  button: { backgroundColor: "#27500A", borderRadius: 10, padding: 16, alignItems: "center" }, buttonText: { color: "white", fontSize: 17, fontWeight: "800" },
  disclosure: { fontSize: 16, lineHeight: 24, color: "#333" }, link: { fontSize: 16, fontWeight: "700", color: "#27500A" } });
