const KEY = "whp_after_signup_ucr";
export function rememberUcrAfterSignup(): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.setItem(KEY, "1"); } catch { /* Account setup still works without stored navigation. */ }
}
export function consumeUcrAfterSignup(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const pending = window.sessionStorage.getItem(KEY) === "1";
    window.sessionStorage.removeItem(KEY);
    return pending;
  } catch { return false; }
}
