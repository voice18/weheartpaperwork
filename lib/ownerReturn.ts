const KEY = "whp_owner_return_after_login";

export function rememberOwnerReturn(path: "/owner-managed" | "/owner-service-plans" | "/owner-ucr" = "/owner-managed"): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.setItem(KEY, path); } catch { /* Browsing can still continue without session storage. */ }
}

export function hasOwnerReturn(): boolean {
  if (typeof window === "undefined") return false;
  try { return ["1", "/owner-managed", "/owner-service-plans", "/owner-ucr"].includes(window.sessionStorage.getItem(KEY) || ""); } catch { return false; }
}

export function ownerReturnPath(): "/owner-managed" | "/owner-service-plans" | "/owner-ucr" {
  if (typeof window === "undefined") return "/owner-managed";
  try { const path = window.sessionStorage.getItem(KEY); return path === "/owner-service-plans" || path === "/owner-ucr"
    ? path : "/owner-managed"; }
  catch { return "/owner-managed"; }
}

export function clearOwnerReturn(): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(KEY); } catch { /* No stored destination to clear. */ }
}
