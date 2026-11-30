import type { Metadata } from "next";
import "./globals.css";
import AppErrorBoundary from "@/components/AppErrorBoundary";

export const metadata: Metadata = {
  title: "DubStudio — Offline AI Dubbing Studio",
  description: "100% offline local PC & browser AI video dubbing studio with waveform timeline and Supertonic 3 TTS",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#06070A] text-[#F5F5F7] antialiased selection:bg-[#0A84FF]/30 selection:text-white">
        <AppErrorBoundary>{children}</AppErrorBoundary>
      </body>
    </html>
  );
}
