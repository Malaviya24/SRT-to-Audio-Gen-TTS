import { execSync } from "child_process";

const env = { ...process.env, CAPACITOR_BUILD: "1" };

console.log("1/2 Building static Next.js export for Capacitor...");
execSync("npx next build", { stdio: "inherit", env });

console.log("2/2 Syncing assets into Android project...");
execSync("npx cap sync android", { stdio: "inherit", env });

console.log("✅ Android web assets synced! Build APK with: cd android && ./gradlew assembleDebug");
