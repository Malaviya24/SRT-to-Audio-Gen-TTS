import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DubStudio — AI Dubbing Studio",
  description: "Browser-only AI video & audio dubbing studio with waveform timeline and Supertonic 3 TTS",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#06070A] text-[#F5F5F7] antialiased selection:bg-[#0A84FF]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
