import { execSync } from "child_process";

const env = { ...process.env, ELECTRON_BUILD: "1" };

console.log("1/3 Staging offline AI weights & native Windows FFmpeg binaries...");
execSync("node scripts/prepare-pc-runtime.mjs", { stdio: "inherit", env });

console.log("2/3 Building static Next.js export for Windows PC...");
execSync("npx next build", { stdio: "inherit", env });

console.log("3/3 Packaging Windows Desktop App with electron-builder...");
execSync("npx electron-builder --win --publish never", { stdio: "inherit", env });

console.log("✅ 100% Offline Windows desktop app built successfully in dist-electron/");
