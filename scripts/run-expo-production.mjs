import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const expoCli = fileURLToPath(new URL("../node_modules/expo/bin/cli", import.meta.url));
const servicePlansV2 = process.argv.includes("--service-plans-v2");
const expoArgs = process.argv.slice(2).filter(arg => arg !== "--service-plans-v2");
const child = spawn(process.execPath, [expoCli, ...expoArgs], {
  env: { ...process.env, EXPO_PUBLIC_APP_ENV: "production",
    EXPO_PUBLIC_SERVICE_PLANS_V2_ENABLED: servicePlansV2 ? "true" : "false" },
  stdio: "inherit",
});
child.on("error", error => {
  console.error("Unable to start the production Expo command.", error);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (signal) { process.kill(process.pid, signal); return; }
  process.exit(code ?? 1);
});
