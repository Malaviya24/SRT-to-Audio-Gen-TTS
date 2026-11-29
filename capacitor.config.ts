import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.malaviya.dubstudio",
  appName: "DubStudio",
  webDir: "out",
  android: {
    allowMixedContent: true,
    backgroundColor: "#0B0C10",
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
