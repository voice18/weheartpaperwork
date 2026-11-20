import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import { Form2290Review } from "./form2290";

export async function saveForm2290(truckId: string, review: Form2290Review, period: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to save this truck.");
  const ref = doc(db, "carriers", user.uid, "vehicles", truckId);
  const storedReview = Object.fromEntries(Object.entries(review).filter(([, value]) => value !== undefined));
  await runTransaction(db, async transaction => {
    const live = await transaction.get(ref);
    if (!live.exists() || live.data()?.status === "inactive" || live.data()?.type !== "truck")
      throw new Error("This truck is no longer active. Refresh before saving.");
    if (review.reviewedVin && review.reviewedVin !== live.data()?.vin)
      throw new Error("The truck VIN changed. Refresh and review Form 2290 again.");
    transaction.update(ref, {
      form2290Periods: { ...(live.data()?.form2290Periods || {}), [period]: storedReview },
      lastUpdated: serverTimestamp(),
    });
  });
}
