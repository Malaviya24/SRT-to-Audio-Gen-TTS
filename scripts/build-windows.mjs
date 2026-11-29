import { execSync } from "child_process";

const env = { ...process.env, ELECTRON_BUILD: "1" };

console.log("1/2 Building static Next.js export for Windows PC...");
execSync("npx next build", { stdio: "inherit", env });

console.log("2/2 Packaging Windows Desktop App with electron-builder...");
execSync("npx electron-builder --win --publish never", { stdio: "inherit", env });

console.log("✅ Windows desktop app built successfully in dist-electron/");
