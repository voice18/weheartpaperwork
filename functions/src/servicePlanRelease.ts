export const STAGING_PROJECT = "weheartpaperwork-staging";
export const PRODUCTION_PROJECT = "dot-compliance-dashboard";

export function servicePlansEnabled(project: string, releaseFlag: string | undefined): boolean {
  return project === STAGING_PROJECT ||
    (project === PRODUCTION_PROJECT && releaseFlag === "true");
}

export function stripeModeForProject(project: string): { secretPrefix: string; sessionPrefix: string } {
  if (project === STAGING_PROJECT) return { secretPrefix: "sk_test_", sessionPrefix: "cs_test_" };
  if (project === PRODUCTION_PROJECT) return { secretPrefix: "sk_live_", sessionPrefix: "cs_live_" };
  throw new Error("Unknown payment project.");
}
